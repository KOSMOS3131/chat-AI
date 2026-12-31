import "fake-indexeddb/auto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { newAccount } from "../src/types";
import * as kaiten from "../src/integrations/kaiten";

const response = (data: unknown) =>
  new Response(JSON.stringify(data), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
afterEach(() => vi.unstubAllGlobals());

describe("Kaiten API", () => {
  it("loads all spaces and groups a board shared between spaces", async () => {
    const first = Array.from({ length: 100 }, (_, index) => ({
      id: index + 1,
      title: `Space ${index + 1}`,
    }));
    const mock = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/spaces"))
        return response(
          url.searchParams.get("offset") === "100"
            ? [{ id: 101, title: "Final" }]
            : first,
        );
      const spaceId = Number(url.pathname.split("/").at(-2));
      return response(
        spaceId === 1
          ? [{ id: 77, title: "Shared", columns: [{ id: 5, title: "To do" }] }]
          : spaceId === 101
            ? [
                {
                  id: 77,
                  title: "Shared",
                  columns: [{ id: 5, title: "To do" }],
                },
              ]
            : [],
      );
    });
    vi.stubGlobal("fetch", mock);
    const account = {
      ...newAccount("kaiten-spaces"),
      kaiten: "https://test.kaiten.ru",
    };
    const boards = await kaiten.boards(account, "fixture-token");
    expect(boards).toHaveLength(1);
    expect(boards[0].spaces).toEqual([
      { id: 1, name: "Space 1" },
      { id: 101, name: "Final" },
    ]);
  });

  it("finds active tasks where the profile is responsible or a participant", async () => {
    const account = {
      ...newAccount("fixture"),
      kaiten: "https://test.kaiten.ru",
      profile: { ...newAccount("fixture").profile, kaitenId: "7" },
    };
    const raw = { title: "Task", board_id: 1, column_id: 2, state: 2 };
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        response([
          {
            ...raw,
            id: 11,
            members: [{ id: 7, type: 2 }],
            board: { spaces: [{ id: 9, primary_path: true }] },
          },
          { ...raw, id: 12, members: [{ id: 7, type: 1 }] },
          { ...raw, id: 13, responsible_id: 7, state: 3 },
        ]),
      ),
    );
    const cards = await kaiten.cards(account, "token", 1, 4);
    expect(
      cards
        .filter((card) => kaiten.isMyTask(account, card))
        .map((card) => card.id),
    ).toEqual([11, 12]);
    expect(kaiten.cardUrl(account, cards[0])).toBe(
      "https://test.kaiten.ru/space/9/boards/card/11",
    );
  });

  it("includes active cards owned by the current Kaiten user", async () => {
    const account = {
      ...newAccount("fixture"),
      kaiten: "https://test.kaiten.ru",
      profile: { ...newAccount("fixture").profile, kaitenId: "7" },
    };
    const mock = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      return response(
        url.searchParams.has("owner_ids")
          ? [{
              id: 21,
              title: "Owned task",
              board_id: 3,
              column_id: 4,
              state: 1,
              owner_id: 7,
            }]
          : [],
      );
    });
    vi.stubGlobal("fetch", mock);

    const cards = await kaiten.myActiveCards(account, "token", "7");

    expect(cards.map((card) => card.id)).toEqual([21]);
    expect(kaiten.isMyTask(account, cards[0])).toBe(true);
    expect(mock).toHaveBeenCalledTimes(3);
  });

  it("creates a planner card on the chosen board and column", async () => {
    const account = {
      ...newAccount("fixture"),
      kaiten: "https://test.kaiten.ru",
    };
    const task = {
      key: "a:task",
      accountId: "a",
      id: "task-1",
      title: "Prepare plan",
      description: "Work",
      due: "2026-12-30",
      boardId: 9,
      columnId: 17,
      state: "draft" as const,
      updatedAt: Date.now(),
    };
    const mock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const card = {
          id: 43,
          title:
            init?.method === "PATCH" ? `#43 ${task.title}` : task.title,
          board_id: 9,
          column_id: 17,
          due_date: "2026-12-30T00:00:00.000Z",
          state: 1,
        };
      return response(card);
    });
    vi.stubGlobal("fetch", mock);
    const card = await kaiten.createPlannerCard(account, "token", task, {
      key: "a:9",
      accountId: "a",
      id: 9,
      name: "Team",
      spaceId: 5,
      columns: [],
    });
    expect(card).toMatchObject({
      id: 43,
      boardId: 9,
      columnId: 17,
      spaceId: 5,
      title: "#43 Prepare plan",
    });
    expect(JSON.parse(mock.mock.calls[0][1]?.body as string)).toMatchObject({
      title: task.title,
      board_id: 9,
      column_id: 17,
      external_id: "ai-chat-manager:task-1",
    });
    expect(mock).toHaveBeenCalledTimes(2);
    expect(mock.mock.calls[1][1]?.method).toBe("PATCH");
    expect(JSON.parse(mock.mock.calls[1][1]?.body as string)).toEqual({
      title: "#43 Prepare plan",
    });
  });
});
