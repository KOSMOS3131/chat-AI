import "fake-indexeddb/auto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { newAccount } from "../src/types";
import { db, removeAccount } from "../src/database";
import * as yandex from "../src/integrations/yandex";
import { beginDeviceAuthorization } from "../src/integrations/yandex/oauth";
import * as kaiten from "../src/integrations/kaiten";
import { saveVault, unlockVault, deleteVault } from "../src/security/vault";
import { secret, setSecret, clearSecrets } from "../src/security";
function response(data: unknown) {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}
afterEach(() => vi.unstubAllGlobals());
describe("Yandex device authorization", () => {
  function mockDeviceResponse(verificationUrl: string) {
    vi.stubGlobal("chrome", {
      permissions: { request: vi.fn().mockResolvedValue(true) },
    });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response({
      device_code: "fixture-device",
      user_code: "fixture-user",
      verification_url: verificationUrl,
      interval: 5,
      expires_in: 300,
    })));
  }

  it.each([
    "https://ya.ru/device",
    "https://oauth.yandex.ru/device",
    "https://oauth.yandex.com/device",
  ])("accepts the Yandex verification URL %s", async (url) => {
    mockDeviceResponse(url);
    const result = await beginDeviceAuthorization("fixture-client");
    expect(result.authorization.verificationUrl).toBe(url);
  });

  it.each([
    "https://ya.ru.example.com/device",
    "http://ya.ru/device",
    "https://ya.ru:8443/device",
    "https://ya.ru/other",
    "https://user@ya.ru/device",
  ])("rejects an untrusted verification URL %s", async (url) => {
    mockDeviceResponse(url);
    await expect(beginDeviceAuthorization("fixture-client")).rejects.toThrow(
      "Яндекс вернул неизвестный адрес авторизации",
    );
  });
});
describe("official API fixture contracts", () => {
  it("encodes chat IDs, paginates chat list and normalizes thread replies", async () => {
    const account = newAccount("fixture");
    account.profile.yandexId = "me";
    const mock = vi
      .fn()
      .mockResolvedValueOnce(
        response({
          items: [
            { id: "0/0/chat", name: "Team", type: "group", is_unread: true },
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
    expect(card).toMatchObject({ ownerId: 7, priority: 1 });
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
