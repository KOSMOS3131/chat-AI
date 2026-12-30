import "fake-indexeddb/auto";
import { describe, it, expect, vi } from "vitest";
import { classify, hasDirectMention } from "../src/monitoring/classify";
import { newAccount } from "../src/types";
import { db, removeAccount } from "../src/database";
import { demo } from "../src/database/demo";
import { csv, report } from "../src/reports";
import { endpoint } from "../src/security";
import { request, ApiError } from "../src/integrations/http";
import { tick, sync, syncMessages } from "../src/monitoring/sync";
import { setSecret } from "../src/security";
import { answer } from "../src/ai";
describe("core", () => {
  it("runs the scheduled monitoring pass and reclassifies saved messages", async () => {
    const account = newAccount("monitoring-pass");
    account.profile.login = "germanov";
    account.enabled = true;
    await db.accounts.add(account);
    await db.chats.add({
      key: account.id + ":chat",
      accountId: account.id,
      id: "chat",
      name: "Рабочий чат",
      type: "group",
      unread: false,
    });
    await db.messages.add({
      key: account.id + ":message",
      accountId: account.id,
      id: "message",
      chatId: "chat",
      chatName: "Рабочий чат",
      author: "Коллега",
      authorId: "colleague",
      text: "@germanov, проверь пожалуйста эту задачу",
      time: Date.now(),
      category: ["messages"],
      confidence: 0,
      reason: "",
      resolved: false,
      own: false,
    });
    await sync(account);
    expect((await db.messages.get(account.id + ":message"))?.category).toContain("mentions");
    await removeAccount(account.id);
  });
  it("answers overdue questions with only overdue tasks assigned to this user", async () => {
    const account = newAccount("assistant-overdue");
    account.profile.kaitenId = "7";
    const messages = [
      { id: "msg", key: "k", accountId: account.id, author: "Other", chatName: "Chat", text: "ordinary message", time: Date.now(), category: ["messages"], resolved: false },
    ] as Parameters<typeof answer>[2];
    const cards = [
      { id: 1, title: "My overdue task", due: "2020-01-01T00:00:00.000Z", responsibleId: 7 },
      { id: 2, title: "Someone else's overdue task", due: "2020-01-01T00:00:00.000Z", responsibleId: 8 },
      { id: 3, title: "My future task", due: "2099-01-01T00:00:00.000Z", responsibleId: 7 },
    ].map((card) => ({
      key: `${account.id}:${card.id}`,
      accountId: account.id,
      description: "",
      boardId: 1,
      columnId: 1,
      blocked: false,
      priority: 0,
      participantIds: [],
      done: false,
      ...card,
    }));
    expect(await answer(account, "Какие задачи просрочены?", messages, cards)).toContain("My overdue task");
    const result = await answer(account, "Какие задачи просрочены?", messages, cards);
    expect(result).not.toContain("Someone else's overdue task");
    expect(result).not.toContain("My future task");
    expect(result).not.toContain("ordinary message");
  });
  it("matches explicit mentions by login, name, or alias", () => {
    const profile = {
      ...newAccount("test").profile,
      login: " @alex ",
      name: "Алексей",
      surname: "Петров",
      aliases: "Alex, Alex P",
    };
    for (const text of ["@alex, привет", "Привет, @ALEX.", "(@alex)"])
      expect(hasDirectMention(text, profile)).toBe(true);
    for (const text of ["@Алексей, привет", "@Алексей Петров", "@Alex P"])
      expect(hasDirectMention(text, profile)).toBe(true);
    for (const text of ["Алексей, привет", "@alexander", "@alex.test", "@other", "mail@alex", "mail@alex.ru"])
      expect(hasDirectMention(text, profile)).toBe(false);
    expect(hasDirectMention("@alex", { ...profile, login: "", name: "", surname: "", aliases: "" })).toBe(false);
  });
  it("distinguishes confirmed and inferred mentions", () => {
    const p = { ...newAccount("test").profile, name: "Алексей", login: "alex" };
    expect(classify("@alex, проверь?", p, false, false)).toMatchObject({
      confidence: 1,
      category: ["messages", "mentions", "questions", "assignments"],
    });
    expect(
      classify("Обновили документацию.", p, false, false).category,
    ).toEqual(["messages"]);
    expect(classify("Сервер недоступен.", p, false, false).category).toEqual([
      "messages",
    ]);
    expect(
      classify("@alex, сервер недоступен.", p, false, false).category,
    ).toContain("incidents");
    expect(classify("Алексей, когда?", p, false, false).confidence).toBe(0.65);
    expect(classify("Проверю", p, true, false).category).toContain(
      "commitments",
    );
  });
  it("isolates and deletes demo account", async () => {
    const id = await demo();
    expect(await demo()).toBe(id);
    expect(await db.messages.where("accountId").equals(id).count()).toBe(6);
    await removeAccount(id);
    expect(await db.messages.where("accountId").equals(id).count()).toBe(0);
  });
  it("syncs Telemost chats through per-chat cursors", async () => {
    const account = newAccount("telemost-auto-chats");
    account.yandex = true;
    account.enabled = true;
    account.chatIds = ["selected"];
    await db.accounts.add(account);
    const sessionData: Record<string, unknown> = {};
    vi.stubGlobal("chrome", { storage: { session: {
      get: async (key: string) => ({ [key]: sessionData[key] }),
      set: async (values: Record<string, unknown>) => Object.assign(sessionData, values),
      remove: async (keys: string | string[]) => { for (const key of Array.isArray(keys) ? keys : [keys]) delete sessionData[key]; },
    } } });
    await setSecret(account.id, "yandex", "fixture-token");
    await db.chats.bulkPut([
      { key: account.id + ":selected", accountId: account.id, id: "selected", name: "Selected", type: "group", unread: false },
      { key: account.id + ":excluded", accountId: account.id, id: "excluded", name: "Excluded", type: "group", unread: false },
    ]);
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/chats"))
        return new Response(JSON.stringify({ items: [
          { id: "selected", name: "Selected", type: "group", is_unread: false },
          { id: "excluded", name: "Excluded", type: "group", is_unread: false },
          { id: "new", name: "New", type: "group", is_unread: false },
        ] }), { status: 200 });
      return new Response(JSON.stringify({ items: [] }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
    await syncMessages(account, true);
    expect((await db.accounts.get(account.id))?.chatIds).toEqual(["selected"]);
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(await db.chats.get(account.id + ":excluded")).toBeDefined();
    expect(await db.chats.get(account.id + ":new")).toBeDefined();
    expect(await db.cursors.where("accountId").equals(account.id).count()).toBe(4);
    expect(await db.messages.where("accountId").equals(account.id).count()).toBe(0);
    await removeAccount(account.id);
  });
  it("delivers a planner reminder once even when monitoring is disabled", async () => {
    const account = newAccount("reminder-fixture");
    account.notifications = false;
    await db.accounts.add(account);
    const task = {
      key: account.id + ":planner-reminder",
      accountId: account.id,
      id: "planner-reminder",
      title: "Проверить срок",
      description: "",
      due: "",
      remindAt: Date.now() - 1000,
      boardId: 3,
      columnId: 4,
      state: "draft" as const,
      updatedAt: Date.now(),
    };
    await db.plannerTasks.add(task);
    await tick();
    await tick();
    expect(await db.notifications.where("accountId").equals(account.id).count()).toBe(1);
    expect(await db.plannerTasks.get(task.key)).toMatchObject({ remindedAt: expect.any(Number) });
    await removeAccount(account.id);
  });
  it("guards endpoint and spreadsheet formula", () => {
    expect(() => endpoint("http://evil.example")).toThrow();
    expect(() => endpoint("https://user:password@test.com")).toThrow();
    expect(csv([["=SUM(1)"]])).toBe('"\'=SUM(1)"');
  });
  it("builds a grouped report instead of listing every message", () => {
    const now = Date.now();
    const messages = [
      { id: "1", chatName: "Support", time: now, category: ["questions", "messages"], resolved: false },
      { id: "2", chatName: "Support", time: now, category: ["messages"], resolved: true },
      { id: "3", chatName: "Ops", time: now, category: ["incidents", "messages"], resolved: false },
    ] as Parameters<typeof report>[0];
    const cards = [{ id: 8, boardId: 2, done: false }] as Parameters<typeof report>[1];
    expect(report(messages, cards, 1, "all")).toEqual([
      ["Чат", "Сообщений", "Открыто", "Вопросы", "Поручения", "Обещания", "Инциденты"],
      ["Support", "2", "1", "1", "0", "0", "0"],
      ["Ops", "1", "1", "0", "0", "0", "1"],
      ["ИТОГО", "3", "2", "1", "0", "0", "1"],
      ["Kaiten: карточки на текущий момент", "1", "1", "", "", "", ""],
    ]);
  });
  it("handles retry-after without exposing response text", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response("secret", {
          status: 429,
          headers: { "Retry-After": "30" },
        }),
      ),
    );
    await expect(request("https://example.com", "token")).rejects.toMatchObject(
      {
        status: 429,
        retry: 30,
        message: "HTTP 429",
      } satisfies Partial<ApiError>,
    );
    vi.unstubAllGlobals();
  });
});
