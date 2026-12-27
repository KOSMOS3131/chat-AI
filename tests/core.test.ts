import "fake-indexeddb/auto";
import { describe, it, expect, vi } from "vitest";
import { classify, hasDirectMention } from "../src/monitoring/classify";
import { newAccount } from "../src/types";
import { db, removeAccount } from "../src/database";
import { demo } from "../src/database/demo";
import { csv } from "../src/reports";
import { endpoint } from "../src/security";
import { request, ApiError } from "../src/integrations/http";
import { tick } from "../src/monitoring/sync";
describe("core", () => {
  it("matches only explicit mentions of the configured login", () => {
    const profile = { ...newAccount("test").profile, login: " @alex ", name: "Алексей" };
    for (const text of ["@alex, привет", "Привет, @ALEX.", "(@alex)"])
      expect(hasDirectMention(text, profile)).toBe(true);
    for (const text of ["Алексей, привет", "@alexander", "@alex.test", "@other", "mail@alex", "mail@alex.ru"])
      expect(hasDirectMention(text, profile)).toBe(false);
    expect(hasDirectMention("@alex", { ...profile, login: "" })).toBe(false);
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
