import { db, key } from "../database";
import { secret, yandexAuthorization } from "../security";
import * as yandex from "../integrations/yandex";
import * as kaiten from "../integrations/kaiten";
import { ApiError } from "../integrations/http";
import { notify, badge } from "../notifications";
import { classify } from "./classify";
import type { Account, Chat } from "../types";
const active = new Map<string, Promise<void>>();
const MESSAGE_SYNC_WINDOW_MS = 24 * 60 * 60 * 1000;
let paused = false;
async function forEachConcurrent<T>(
  items: T[],
  concurrency: number,
  run: (item: T) => Promise<void>,
) {
  let next = 0;
  const results = await Promise.allSettled(
    Array.from({ length: Math.min(concurrency, items.length) }, async () => {
      while (next < items.length) await run(items[next++]);
    }),
  );
  const failed = results.find(
    (result): result is PromiseRejectedResult => result.status === "rejected",
  );
  if (failed) throw failed.reason;
}
async function service(
  a: Account,
  name: string,
  run: () => Promise<void>,
  force: boolean,
) {
  const k = key(a.id, name);
  const old = await db.cursors.get(k);
  if (!force && old && old.next > Date.now()) return;
  try {
    await run();
    await db.cursors.put({
      key: k,
      accountId: a.id,
      service: name,
      last: Date.now(),
      error: "",
      failures: 0,
      next: Date.now() + a.interval * 60000,
    });
  } catch (e) {
    const failures = (old?.failures || 0) + 1;
    const error =
      e instanceof ApiError
        ? e.status === 401 || e.status === 403
          ? "Нужна повторная авторизация (HTTP " + e.status + ")"
          : e.message
        : "Сеть или токен недоступны";
    await db.cursors.put({
      key: k,
      accountId: a.id,
      service: name,
      last: old?.last || 0,
      error,
      failures,
      next:
        Date.now() +
        Math.max(
          Math.min(3600, 60 * 2 ** Math.min(failures, 6)),
          e instanceof ApiError ? e.retry : 0,
        ) *
          1000,
    });
  }
}
async function syncChat(a: Account, c: Chat, t: string, threadId?: string, allowAutomation = true) {
  const cursorKey = key(
    a.id,
    "chat:" + c.id + (threadId ? ":" + threadId : ""),
  );
  const stored = await db.cursors.get(cursorKey);
  const now = Date.now();
  const cutoff = Math.max(
    now - a.retention * 86400000,
    now - MESSAGE_SYNC_WINDOW_MS,
  );
  const threshold = Math.max(cutoff, (stored?.last || 0) - 86400000);
  // Abandon a stale historical backfill and restart from the latest page.
  let cursor = stored?.cursor && stored.next >= cutoff ? stored.cursor : undefined;
  const started = cursor ? stored!.next : now;
  const account = await db.accounts.get(a.id);
  const rule = account?.automation;
  for (let i = 0; i < 5; i++) {
    const page = await yandex.history(a, c, t, cursor, false, threadId);
    const messages = page.messages.filter((m) => m.time >= cutoff);
    const oldMessages = await db.messages.bulkGet(messages.map((m) => m.key));
    await db.messages.bulkPut(messages.map((m, index) => {
      const old = oldMessages[index];
      return {
        ...m,
        resolved: old?.resolved || false,
        commitmentBlocked: old?.commitmentBlocked || false,
        unread: old?.unread,
      };
    }));
    for (let index = 0; index < messages.length; index++) {
      const m = messages[index];
      const old = oldMessages[index];
      if (
        allowAutomation &&
        !globalThis.chrome?.runtime?.id &&
        !old &&
        rule?.enabled &&
        m.time >= rule.after &&
        m.category.includes("assignments") &&
        m.reason === "Прямое @-упоминание" &&
        a.kaiten &&
        a.boardIds.includes(rule.boardId)
      ) {
        const kaitenToken = await secret(a.id, "kaiten");
        if (kaitenToken)
          try {
            await kaiten.createCard(
              a,
              kaitenToken,
              m,
              rule.boardId,
              rule.columnId,
              m.text.slice(0, 100),
              "",
            );
            await notify(
              a,
              "auto:" + m.key,
              "По разрешённому правилу создана карточка Kaiten",
            );
          } catch {
            await notify(
              a,
              "auto-error:" + m.key,
              "Проверьте проект карточки Kaiten",
            );
          }
      }
      if (!old && m.category.some((x) => x !== "messages"))
        await notify(a, m.key, "Новое рабочее обращение");
      if (m.replyIds?.length) {
        await db.messages
          .where("accountId")
          .equals(a.id)
          .filter(
            (r) =>
              r.chatId === m.chatId &&
              m.replyIds!.includes(r.id) &&
              r.category.includes("questions"),
          )
          .modify({ resolved: true });
      }
    }
    const repliedToIds = page.messages
      .flatMap((m) => m.replyIds || []);
    if (repliedToIds.length)
      await db.messages
        .where("accountId")
        .equals(a.id)
        .filter(
          (r) =>
            r.chatId === c.id &&
            repliedToIds.includes(r.id) &&
            r.category.includes("questions"),
        )
        .modify({ resolved: true });
    if (!threadId) {
      const threads = [
        ...new Set(
          page.messages.map((m) => m.threadId).filter((x): x is string => !!x),
        ),
      ];
      await forEachConcurrent(threads, 3, (thread) =>
        syncChat(a, c, t, thread, allowAutomation),
      );
    }
    cursor = page.messages.some((m) => m.time < threshold)
      ? undefined
      : page.cursor;
    await db.cursors.put({
      key: cursorKey,
      accountId: a.id,
      service: "chat:" + c.id,
      last: cursor ? stored?.last || 0 : started,
      error: "",
      failures: 0,
      next: started,
      cursor,
    });
    if (!cursor) break;
  }
}
async function syncUnread(a: Account, c: Chat, t: string) {
  const ids = new Set<string>();
  let cursor: string | undefined;
  const cutoff = Date.now() - MESSAGE_SYNC_WINDOW_MS;
  if (c.unread)
    do {
      const page = await yandex.history(a, c, t, cursor, true);
      for (const m of page.messages) if (m.time >= cutoff) ids.add(m.key);
      cursor = page.cursor;
      if (
        page.messages.some((m) => m.time < cutoff)
      )
        break;
    } while (cursor);
  await db.messages
    .where("[accountId+chatId]")
    .equals([a.id, c.id])
    .modify((m) => {
      m.unread = ids.has(m.key);
    });
}
async function runMessageSync(a: Account, force: boolean) {
  const current = await db.accounts.get(a.id);
  if (!current || (!force && !current.enabled) || !current.yandex) return;
  await service(a, "Телемост", async () => {
    const authorization = await yandexAuthorization(a.id);
    if (!authorization || (authorization.expires && authorization.expires <= Date.now()))
      throw new ApiError(401);
    const chats = await yandex.chats(current, authorization.token, current.includePrivateChats);
    await db.chats.bulkPut(chats);
    await forEachConcurrent(chats, 3, async (chat) => {
      // The first sync walks back through retained history. Later runs normally
      // fetch only the recent overlap and any pages newer than the saved cursor.
      for (let batch = 0; batch < 100; batch++) {
        const cursorKey = key(a.id, "chat:" + chat.id);
        const before = (await db.cursors.get(cursorKey))?.cursor;
        await syncChat(current, chat, authorization.token, undefined, false);
        const after = (await db.cursors.get(cursorKey))?.cursor;
        if (!after || after === before) break;
      }
    });
  }, force);
}
export function syncMessages(a: Account, force = false): Promise<void> {
  const existing = active.get(a.id);
  if (existing) return existing;
  const task = runMessageSync(a, force).finally(() => active.delete(a.id));
  active.set(a.id, task);
  return task;
}
export function sync(a: Account, force = false): Promise<void> {
  const existing = active.get(a.id);
  if (existing) return existing;
  const task = runSync(a, force).finally(() => active.delete(a.id));
  active.set(a.id, task);
  return task;
}
export async function awaitSync(id: string) {
  await active.get(id);
}
export async function pauseMonitoring() {
  paused = true;
  await Promise.allSettled(active.values());
}
export function resumeMonitoring() {
  paused = false;
}
async function runSync(a: Account, force: boolean) {
  if (paused) return;
  const current = await db.accounts.get(a.id);
  if (!current || (!force && !current.enabled)) return;
  if (!force) {
    const now = Date.now();
    const services = [
      ...(current.yandex ? ["Телемост"] : []),
      ...(current.kaiten ? ["Kaiten"] : []),
    ];
    const due = await Promise.all(services.map((name) => db.cursors.get(key(a.id, name))));
    if (due.length && due.every((cursor) => cursor && cursor.next > now)) return;
  }
  const savedChats = new Map(
    (await db.chats.where("accountId").equals(a.id).toArray()).map((chat) => [
      chat.id,
      chat,
    ]),
  );
  const savedMessages = await db.messages
    .where("accountId")
    .equals(a.id)
    .toArray();
  await db.messages.bulkPut(
    savedMessages.map((message) => ({
      ...message,
      ...classify(
        message.text,
        a.profile,
        message.own,
        savedChats.get(message.chatId)?.type === "private",
        message.reason === "Ответ на ваше сообщение",
      ),
    })),
  );
  if (a.yandex)
    await service(
      a,
      "Телемост",
      async () => {
        const authorization = await yandexAuthorization(a.id);
        if (
          !authorization ||
          (authorization.expires && authorization.expires <= Date.now())
        )
          throw new ApiError(401);
        const t = authorization.token;
        const chats = await yandex.chats(a, t, a.includePrivateChats);
        const chatIds = chats.map((chat) => chat.id);
        if (chatIds.length !== a.chatIds.length || chatIds.some((id) => !a.chatIds.includes(id))) {
          a = { ...a, chatIds };
          await db.accounts.update(a.id, { chatIds: a.chatIds });
        }
        if (!a.includePrivateChats) {
          const privateChats = await db.chats
            .where("accountId")
            .equals(a.id)
            .filter((chat) => chat.type === "private")
            .toArray();
          const privateIds = new Set(privateChats.map((chat) => chat.id));
          if (privateIds.size) {
            await db.transaction("rw", db.chats, db.messages, db.cursors, async () => {
              await db.chats.bulkDelete(privateChats.map((chat) => chat.key));
              await db.messages
                .where("accountId")
                .equals(a.id)
                .filter((message) => privateIds.has(message.chatId))
                .delete();
              await db.cursors
                .where("accountId")
                .equals(a.id)
                .filter((cursor) => [...privateIds].some((chatId) =>
                  cursor.service === "chat:" + chatId ||
                  cursor.service.startsWith("chat:" + chatId + ":"),
                ))
                .delete();
            });
          }
        }
        await db.chats.bulkPut(chats);
        await forEachConcurrent(chats, 3, async (c) => {
          await syncChat(a, c, t);
          await syncUnread(a, c, t);
        });
      },
      force,
    );
  if (a.kaiten)
    await service(
      a,
      "Kaiten",
      async () => {
        const t = await secret(a.id, "kaiten");
        if (!t) throw new ApiError(401);
        let notificationAccount = a;
        if (!a.profile.kaitenId.trim()) {
          const user = await kaiten.currentUser(a, t);
          notificationAccount = {
            ...a,
            profile: { ...a.profile, kaitenId: String(user.id) },
          };
          await db.accounts.update(a.id, {
            "profile.kaitenId": String(user.id),
          });
        }
        const boards = await kaiten.boards(a, t);
        await db.boards.bulkPut(boards);
        const [cards, completedCards] = await Promise.all([
          kaiten.myActiveCards(a, t, notificationAccount.profile.kaitenId),
          kaiten.myCompletedCards(a, t, notificationAccount.profile.kaitenId),
        ]);
        const previous = await db.cards.where("accountId").equals(a.id).toArray();
        const old = new Map(previous.map((c) => [c.id, c]));
        const completedAt = Date.now();
        for (const card of completedCards) {
          const before = old.get(card.id);
          if (before && !before.done) {
            const day = new Date(completedAt).toLocaleDateString("en-CA");
            const completionKey = key(a.id, "kaiten-completed:" + card.id + ":" + day);
            if (!(await db.kaitenCompletions.get(completionKey))) {
              await db.kaitenCompletions.put({
                key: completionKey,
                accountId: a.id,
                cardId: card.id,
                title: card.title,
                boardId: card.boardId,
                completedAt,
              });
            }
          }
        }
        await db.transaction("rw", db.cards, async () => {
          await db.cards.where("accountId").equals(a.id).delete();
          await db.cards.bulkPut(cards);
        });
        for (const c of cards) {
          if (!kaiten.isMyTask(notificationAccount, c)) continue;
          if (!c.done && c.due && Date.parse(c.due) < Date.now())
            await notify(
              a,
              "overdue:" + c.id + ":" + c.due,
              "Просроченная задача Kaiten",
              c.id,
            );
          const before = old.get(c.id);
          if (
            before &&
            (before.columnId !== c.columnId ||
              before.due !== c.due ||
              before.blocked !== c.blocked)
          )
            await notify(
              a,
              "change:" +
                c.id +
                ":" +
                c.columnId +
                ":" +
                c.due +
                ":" +
                c.blocked,
              "Изменена задача Kaiten",
              c.id,
            );
        }
      },
      force,
    );
  await db.messages
    .where("[accountId+time]")
    .between([a.id, 0], [a.id, Date.now() - a.retention * 86400000])
    .delete();
  const questions = await db.messages
    .where("accountId")
    .equals(a.id)
    .filter(
      (m) =>
        !m.resolved &&
        m.category.includes("questions") &&
        m.time < Date.now() - 3600000,
    )
    .toArray();
  for (const m of questions)
    await notify(a, "question:" + m.key, "Напоминание о вопросе без ответа");
  await badge();
}
export async function tick() {
  for (const a of await db.accounts.toArray()) {
    await plannerReminders(a);
    await plannerReportReminder(a);
  }
}
async function plannerReportReminder(a: Account) {
  const settings = await db.plannerReportSettings.get(a.id);
  if (!settings?.enabled || !/^\d{2}:\d{2}$/.test(settings.time)) return;
  const now = new Date();
  const [hours, minutes] = settings.time.split(":").map(Number);
  if (now.getHours() * 60 + now.getMinutes() < hours * 60 + minutes) return;
  const day = [now.getFullYear(), String(now.getMonth() + 1).padStart(2, "0"), String(now.getDate()).padStart(2, "0")].join("-");
  await notify(a, "planner-report:" + day, "В планировщике готова сводка обещаний и задач");
}
async function plannerReminders(a: Account) {
  const due = await db.plannerTasks
    .where("accountId")
    .equals(a.id)
    .filter(
      (task) =>
        !!task.remindAt &&
        !task.remindedAt &&
        !task.completedAt &&
        task.remindAt <= Date.now(),
    )
    .toArray();
  for (const task of due) {
    const notificationId = "planner-reminder:" + task.id + ":" + task.remindAt;
    if (!(await db.notifications.get(key(a.id, notificationId)))) {
      try {
        await notify(a, notificationId, "Напоминание: " + task.title);
      } catch {
        continue;
      }
    }
    await db.plannerTasks.update(task.key, { remindedAt: Date.now() });
  }
}
