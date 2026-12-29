import "fake-indexeddb/auto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { newAccount } from "../src/types";
import { db, removeAccount } from "../src/database";
import * as yandex from "../src/integrations/yandex";
import {
  beginOAuth,
  finishOAuth,
  pendingOAuthUrl,
} from "../src/integrations/yandex/oauth";
import * as kaiten from "../src/integrations/kaiten";
import { saveVault, unlockVault, deleteVault } from "../src/security/vault";
import {
  secret,
  setSecret,
  clearSecrets,
  clearServiceSecret,
  setRememberAuthorization,
  yandexAuthorization,
} from "../src/security";
function response(data: unknown) {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}
afterEach(() => vi.unstubAllGlobals());
describe("Yandex PKCE authorization", () => {
  it("keeps the authorization URL after a failed exchange and uses PKCE without a client secret", async () => {
    const storage: Record<string, unknown> = {};
    vi.stubGlobal("chrome", {
      permissions: { request: vi.fn().mockResolvedValue(true) },
      storage: {
        session: {
          get: async (key: string) => ({ [key]: storage[key] }),
          set: async (values: Record<string, unknown>) =>
            Object.assign(storage, values),
          remove: async (key: string) => {
            delete storage[key];
          },
        },
      },
    });
    const mock = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({ error: "invalid_grant" }, { status: 400 }),
      )
      .mockResolvedValueOnce(
        response({ access_token: "fixture-token", expires_in: 300 }),
      );
    vi.stubGlobal("fetch", mock);
    const url = new URL(await beginOAuth("fixture-account", "fixture-client"));
    expect(url.origin + url.pathname).toBe("https://oauth.yandex.ru/authorize");
    expect(url.searchParams.get("redirect_uri")).toBe(
      "https://oauth.yandex.ru/verification_code",
    );
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(mock).not.toHaveBeenCalled();
    await expect(finishOAuth("fixture-account", "1111111")).rejects.toThrow(
      "invalid_grant",
    );
    expect(await pendingOAuthUrl("fixture-account")).toBe(url.href);
    const result = await finishOAuth("fixture-account", "2222222");
    expect(result.token).toBe("fixture-token");
    const params = new URLSearchParams(mock.mock.calls[1][1].body);
    expect(params.get("grant_type")).toBe("authorization_code");
    expect(params.get("code")).toBe("2222222");
    expect(params.has("client_secret")).toBe(false);
    const verifier = params.get("code_verifier")!;
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(verifier),
    );
    expect(url.searchParams.get("code_challenge")).toBe(
      Buffer.from(digest).toString("base64url"),
    );
    expect(await pendingOAuthUrl("fixture-account")).toBe("");
  });
});
describe("official API fixture contracts", () => {
  it("loads every Kaiten space page and groups shared boards by their spaces", async () => {
    const firstPage = Array.from({ length: 100 }, (_, index) => ({
      id: index + 1,
      title: `Space ${index + 1}`,
    }));
    const secondPage = [{ id: 101, title: "Final space" }];
    const mock = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/spaces"))
        return response(url.searchParams.get("offset") === "100" ? secondPage : firstPage);
      const spaceId = Number(url.pathname.split("/").at(-2));
      const boardRows = spaceId === 1
        ? [{ id: 77, title: "Shared board", columns: [{ id: 5, title: "To do" }] }]
        : spaceId === 101
          ? [
              { id: 77, title: "Shared board", columns: [{ id: 5, title: "To do" }] },
              { id: 88, title: "Last board", columns: [{ id: 6, title: "Inbox" }] },
            ]
          : [];
      return response(boardRows);
    });
    vi.stubGlobal("fetch", mock);

    const account = newAccount("kaiten-spaces");
    account.kaiten = "https://test.kaiten.ru";
    const result = await kaiten.boards(account, "fixture-token");

    expect(mock.mock.calls.filter(([input]) => new URL(String(input)).pathname.endsWith("/spaces"))).toHaveLength(2);
    expect(result.map((board) => board.id)).toEqual([77, 88]);
    expect(result[0].spaces).toEqual([
      { id: 1, name: "Space 1" },
      { id: 101, name: "Final space" },
    ]);
    expect(result[1]).toMatchObject({
      name: "Last board",
      spaceId: 101,
      spaceName: "Final space",
    });
  });
  it("restores remembered service authorizations independently after a browser restart", async () => {
    const data: Record<string, unknown> = {};
    const session = {
      get: async (key: string) => ({ [key]: data[key] }),
      set: async (values: Record<string, unknown>) =>
        Object.assign(data, values),
      remove: async (keys: string | string[]) => {
        for (const key of Array.isArray(keys) ? keys : [keys]) delete data[key];
      },
    };
    vi.stubGlobal("chrome", { storage: { session } });
    const account = newAccount("remember-test");
    await db.accounts.add(account);
    const id = account.id;
    const expiry = Date.now() + 600000;
    await setSecret(id, "yandex", "fixture-yandex", expiry);
    await setSecret(id, "kaiten", "fixture-kaiten");
    await setSecret(id, "ai", "fixture-ai");
    expect(await db.rememberedAuth.get(id)).toBeUndefined();
    await setRememberAuthorization(id, true);
    const record = (await db.rememberedAuth.get(id))!;
    expect(record.key.extractable).toBe(false);
    expect(record.yandex?.cipher).toBeInstanceOf(ArrayBuffer);
    expect(new TextDecoder().decode(record.yandex!.cipher)).not.toContain(
      "fixture-yandex",
    );
    await session.remove(Object.keys(data));
    expect(await yandexAuthorization(id)).toEqual({
      token: "fixture-yandex",
      expires: expiry,
    });
    expect(await secret(id, "kaiten")).toBe("fixture-kaiten");
    expect(await secret(id, "ai")).toBeUndefined();
    await setSecret(id, "yandex", "new-yandex", expiry + 1);
    await clearServiceSecret(id, "kaiten");
    await session.remove(Object.keys(data));
    expect(await secret(id, "kaiten")).toBeUndefined();
    expect(await yandexAuthorization(id)).toEqual({
      token: "new-yandex",
      expires: expiry + 1,
    });
    await setRememberAuthorization(id, false);
    expect(await db.rememberedAuth.get(id)).toBeUndefined();
    expect(await secret(id, "yandex")).toBe("new-yandex");
    await session.remove(Object.keys(data));
    expect(await secret(id, "yandex")).toBeUndefined();
    await setRememberAuthorization(id, true);
    await setSecret(id, "kaiten", "fixture-kaiten");
    await clearSecrets(id);
    expect(await db.rememberedAuth.get(id)).toBeUndefined();
    expect(await secret(id, "kaiten")).toBeUndefined();
    await removeAccount(id);
  });
  it("identifies responsible users and participants in active Kaiten tasks and links to their actual spaces", async () => {
    const account = newAccount("fixture");
    account.kaiten = "https://test.kaiten.ru";
    account.profile.kaitenId = "7";
    const raw = { title: "Task", board_id: 1, column_id: 2, state: 2 };
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        response([
          {
            ...raw,
            id: 11,
            owner_id: 8,
            members: [{ id: 7, type: 2 }],
            board: { spaces: [{ id: 9, primary_path: true }] },
          },
          {
            ...raw,
            id: 12,
            owner_id: 7,
            members: [
              { id: 7, type: 1 },
              { id: 8, type: 2 },
            ],
          },
          { ...raw, id: 13, owner_id: 7, members: [] },
          { ...raw, id: 14, responsible_id: 7, state: 3 },
          { ...raw, id: 15, responsible_id: 7 },
        ]),
      ),
    );
    const cards = await kaiten.cards(account, "token", 1, 4);
    expect(
      cards
        .filter((card) => kaiten.isMyTask(account, card))
        .map((card) => card.id),
    ).toEqual([11, 12, 15]);
    expect(
      cards
        .filter((card) => kaiten.isMyTask(account, card, "responsible"))
        .map((card) => card.id),
    ).toEqual([11, 15]);
    expect(
      cards
        .filter((card) => kaiten.isMyTask(account, card, "participant"))
        .map((card) => card.id),
    ).toEqual([12]);
    expect(kaiten.cardUrl(account, cards[0])).toBe(
      "https://test.kaiten.ru/space/9/boards/card/11",
    );
    expect(kaiten.cardUrl(account, cards[1])).toBe(
      "https://test.kaiten.ru/space/4/boards/card/12",
    );
    expect(
      kaiten.isMyTask(account, {
        ...cards[0],
        responsibleId: undefined,
        ownerId: 7,
      }),
    ).toBe(false);
    expect(
      kaiten.isMyTask(
        { ...account, profile: { ...account.profile, kaitenId: "" } },
        cards[0],
      ),
    ).toBe(false);
  });
  it("keeps responsible_id when members omit the responsible and trusts member_ids for partial members", async () => {
    const account = newAccount("kaiten-partial-members");
    account.kaiten = "https://test.kaiten.ru";
    account.profile.kaitenId = "7";
    const raw = { title: "Partial", board_id: 1, column_id: 2, state: 2 };
    const mock = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      if (url.searchParams.has("responsible_ids"))
        return response([{ ...raw, id: 21, responsible_id: 7, members: [{ id: 8, type: 1 }] }]);
      if (url.searchParams.has("member_ids"))
        return response([{ ...raw, id: 22, responsible_id: 8, members: [{ id: 8, type: 2 }] }]);
      return response([]);
    });
    vi.stubGlobal("fetch", mock);
    const cards = await kaiten.myActiveCards(account, "token", "7");
    expect(cards.map((card) => card.id)).toEqual([21, 22]);
    expect(cards[0].responsibleId).toBe(7);
    expect(cards[1].participantIds).toContain(7);
  });
  it("encodes chat IDs, paginates chat list and normalizes thread replies", async () => {
    const account = newAccount("fixture");
    account.profile.yandexId = "me";
    const mock = vi
      .fn()
      .mockResolvedValueOnce(
        response({
          items: [
            { id: "0/0/chat", name: "Team", type: "group", is_unread: true },
            {
              id: "meeting",
              name: "Встреча в Телемосте",
              type: "group",
              is_unread: false,
            },
            {
              id: "meeting-created",
              name: "Встреча в Телемосте (чат создан 07.12 в 11:44)",
              type: "group",
              is_unread: false,
            },
            {
              id: "private",
              name: "Личный чат",
              type: "private",
              is_unread: false,
            },
          ],
          iteration_key: "cursor+",
        }),
      )
      .mockResolvedValueOnce(response({ items: [] }))
      .mockResolvedValueOnce(
        response({
          items: [
            {
              id: 1234567890123456,
              author: { id: "other", display_name: "Colleague" },
              text: "Проверь, пожалуйста?",
              created_at: "2026-12-25T10:00:00Z",
              chat: { thread_id: 42 },
              forwarded_messages: [
                { type: "reply", message: { id: 123, author: { id: "me" } } },
              ],
            },
          ],
        }),
      );
    vi.stubGlobal("fetch", mock);
    const chats = await yandex.chats(account, "test");
    expect(chats).toHaveLength(1);
    expect(chats.map((chat) => chat.name)).toEqual(["Team"]);
    expect(mock.mock.calls[1][0]).toContain("iteration_key=cursor%2B");
    const page = await yandex.history(
      account,
      chats[0],
      "test",
      undefined,
      true,
      "42",
    );
    expect(mock.mock.calls[2][0]).toContain(
      "0%2F0%2Fchat/threads/42/messages?limit=100&unread_only=true",
    );
    expect(mock.mock.calls[2][1].headers.Authorization).toBe("OAuth test");
    expect(page.messages[0]).toMatchObject({
      threadId: "42",
      replyIds: ["123"],
      confidence: 1,
      category: ["messages", "mentions", "questions", "assignments"],
      unread: true,
    });
  });
  it("creates a Kaiten card once and includes explicit responsible and ASAP", async () => {
    const a = newAccount("fixture");
    a.kaiten = "https://test.kaiten.ru";
    await db.accounts.add(a);
    const chat = {
      key: a.id + ":c",
      id: "c",
      accountId: a.id,
      name: "Team",
      type: "group",
      unread: false,
    };
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce(
        response({
          items: [
            { id: 1, text: "Проверь", created_at: "2026-12-25T10:00:00Z" },
          ],
        }),
      ),
    );
    const m = (await yandex.history(a, chat, "token")).messages[0];
    const mock = vi
      .fn()
      .mockResolvedValueOnce(response([]))
      .mockResolvedValueOnce(
        response({
          id: 42,
          title: "Проверка",
          board_id: 1,
          column_id: 2,
          responsible_id: 7,
          asap: true,
          state: 1,
        }),
      );
    vi.stubGlobal("fetch", mock);
    const card = await kaiten.createCard(
      a,
      "token",
      m,
      1,
      2,
      "Проверка",
      "",
      7,
      true,
    );
    expect(card).toMatchObject({ responsibleId: 7, priority: 1 });
    expect(JSON.parse(mock.mock.calls[1][1].body)).toMatchObject({
      responsible_id: 7,
      asap: true,
      board_id: 1,
      column_id: 2,
    });
    await expect(
      kaiten.createCard(a, "token", m, 1, 2, "Проверка", ""),
    ).rejects.toThrow("Карточка уже создана");
    expect(mock).toHaveBeenCalledTimes(2);
    await removeAccount(a.id);
  });
  it("creates a planner task on the selected Kaiten board and column", async () => {
    const a = newAccount("fixture");
    a.kaiten = "https://test.kaiten.ru";
    const task = {
      key: a.id + ":planner-1",
      accountId: a.id,
      id: "planner-1",
      title: "Сверить отчёт",
      description: "Проверить итоговые цифры",
      due: "2026-12-30",
      boardId: 9,
      columnId: 17,
      state: "draft" as const,
      updatedAt: Date.now(),
    };
    await db.boards.put({ key: a.id + ":9", accountId: a.id, id: 9, name: "Команда", spaceId: 5, columns: [] });
    const mock = vi.fn().mockResolvedValue(response({
      id: 43,
      title: task.title,
      board_id: 9,
      column_id: 17,
      due_date: "2026-12-30T00:00:00.000Z",
      state: 1,
    }));
    vi.stubGlobal("fetch", mock);
    const card = await kaiten.createPlannerCard(a, "token", task, { key: a.id + ":9", accountId: a.id, id: 9, name: "Team", spaceId: 5, columns: [] });
    expect(card).toMatchObject({ id: 43, boardId: 9, columnId: 17, spaceId: 5 });
    expect(JSON.parse(mock.mock.calls[0][1].body)).toMatchObject({
      title: task.title,
      description: task.description,
      board_id: 9,
      column_id: 17,
      external_id: "ai-chat-manager:planner-1",
    });
    await db.boards.delete(a.id + ":9");
  });
  it("encrypts tokens and unlocks only with the correct password", async () => {
    const area = () => {
      const data: Record<string, unknown> = {};
      return {
        get: async (k: string) => ({ [k]: data[k] }),
        set: async (v: Record<string, unknown>) => {
          Object.assign(data, v);
        },
        remove: async (keys: string | string[]) => {
          for (const k of Array.isArray(keys) ? keys : [keys]) delete data[k];
        },
      };
    };
    const local = area(),
      session = area();
    vi.stubGlobal("chrome", { storage: { local, session } });
    const id = "vault-test";
    await setSecret(id, "yandex", "fake-secret");
    await saveVault(id, "long-password-123");
    expect(JSON.stringify(await local.get("vault:" + id))).not.toContain(
      "fake-secret",
    );
    await clearSecrets(id);
    await expect(unlockVault(id, "invalid-password")).rejects.toThrow(
      "Неверный пароль",
    );
    await unlockVault(id, "long-password-123");
    expect(await secret(id, "yandex")).toBe("fake-secret");
    await deleteVault(id);
    expect(await secret(id, "yandex")).toBeUndefined();
  });
});
