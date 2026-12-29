import { request } from "../http";
import { classify } from "../../monitoring/classify";
import { key } from "../../database";
import type { Account, Chat, Message } from "../../types";
export const origin = "https://cloud-api.yandex.net";
const base = origin + "/v1/telemost-api";
interface Page<T> {
  items: T[];
  iteration_key?: string;
}
interface YChat {
  id: string;
  name?: string;
  type: string;
  is_unread: boolean;
}
interface YMessage {
  id: number;
  author?: { id: string; display_name: string };
  text?: string;
  created_at: string;
  chat?: { thread_id?: number };
  thread_id?: number;
  forwarded_messages?: {
    type?: string;
    message?: { id: number; author?: { id: string } };
  }[];
}
export function isShortMeetingChat(name: string) {
  return /^\u0412\u0441\u0442\u0440\u0435\u0447\u0430 \u0432 \u0422\u0435\u043b\u0435\u043c\u043e\u0441\u0442\u0435/i.test(
    name.trim(),
  );
}
export async function chats(account: Account, token: string, includePrivate = false) {
  const items: Chat[] = [];
  let cursor = "";
  do {
    const page: Page<YChat> = await request(
      base +
        "/chats?limit=100" +
        (cursor ? "&iteration_key=" + encodeURIComponent(cursor) : ""),
      token,
      "OAuth",
    );
    items.push(
      ...page.items
        .filter(
          (c) =>
            (includePrivate || c.type !== "private") &&
            !isShortMeetingChat(c.name || ""),
        )
        .map((c) => ({
          key: key(account.id, c.id),
          accountId: account.id,
          id: c.id,
          name: c.name || c.id,
          type: c.type,
          unread: c.is_unread,
        })),
    );
    cursor = page.iteration_key || "";
  } while (cursor);
  return items;
}
export async function history(
  account: Account,
  chat: Chat,
  token: string,
  cursor?: string,
  unread = false,
  threadId?: string,
) {
  const page = await request<Page<YMessage>>(
    base +
      "/chats/" +
      encodeURIComponent(chat.id) +
      (threadId ? "/threads/" + encodeURIComponent(threadId) : "") +
      "/messages?limit=100" +
      (cursor ? "&iteration_key=" + encodeURIComponent(cursor) : "") +
      (unread ? "&unread_only=true" : ""),
    token,
    "OAuth",
  );
  return {
    cursor: page.iteration_key,
    messages: page.items.map((m): Message => {
      const own =
        !!account.profile.yandexId && m.author?.id === account.profile.yandexId;
      const replies = m.forwarded_messages || [];
      return {
        key: key(account.id, chat.id + ":" + m.id),
        accountId: account.id,
        id: String(m.id),
        chatId: chat.id,
        chatName: chat.name,
        author: m.author?.display_name || "Система",
        authorId: m.author?.id || "",
        text: m.text || "",
        time: Date.parse(m.created_at),
        resolved: false,
        own,
        threadId:
          m.thread_id || m.chat?.thread_id
            ? String(m.thread_id || m.chat?.thread_id)
            : undefined,
        unread: unread || undefined,
        replyIds: replies.flatMap((r) =>
          r.type === "reply" && r.message ? [String(r.message.id)] : [],
        ),
        ...classify(
          m.text || "",
          account.profile,
          own,
          chat.type === "private",
          replies.some(
            (r) =>
              r.type === "reply" &&
              !!account.profile.yandexId &&
              r.message?.author?.id === account.profile.yandexId,
          ),
        ),
      };
    }),
  };
}
