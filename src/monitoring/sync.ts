import { db, key } from "../database";
import { secret } from "../security";
import * as kaiten from "../integrations/kaiten";
import { ApiError } from "../integrations/http";
import { notify } from "../notifications";
import { syncWorkStatus } from "../planner/kaiten-sync";
import type { Account } from "../types";

const active = new Map<string, Promise<void>>();
let paused = false;

async function service(
  a: Account,
  run: (token: string) => Promise<void>,
  force: boolean,
) {
  const serviceKey = key(a.id, "Kaiten");
  const old = await db.cursors.get(serviceKey);
  if (!force && old && old.next > Date.now()) return;
  try {
    const token = await secret(a.id, "kaiten");
    if (!token) throw new ApiError(401);
    await run(token);
    await db.cursors.put({
      key: serviceKey,
      accountId: a.id,
      service: "Kaiten",
      last: Date.now(),
      error: "",
      failures: 0,
      next: Date.now() + a.interval * 60000,
    });
  } catch (error) {
    const failures = (old?.failures || 0) + 1;
    const message =
      error instanceof ApiError
        ? error.status === 401 || error.status === 403
          ? `Требуется повторная авторизация (HTTP ${error.status})`
          : error.message
        : "Не удалось синхронизировать Kaiten";
    await db.cursors.put({
      key: serviceKey,
      accountId: a.id,
      service: "Kaiten",
      last: old?.last || 0,
      error: message,
      failures,
      next:
        Date.now() +
        Math.max(
          Math.min(3600, 60 * 2 ** Math.min(failures, 6)),
          error instanceof ApiError ? error.retry : 0,
        ) *
          1000,
    });
  }
}

export function sync(a: Account, force = false): Promise<void> {
  const existing = active.get(a.id);
  if (existing) return existing;
  const task = (async () => {
    if (paused) return;
    const current = await db.accounts.get(a.id);
    if (!current || (!force && !current.enabled)) return;
    if (current.kaiten) await syncKaitenWithForce(current, force);
  })().finally(() => active.delete(a.id));
  active.set(a.id, task);
  return task;
}

async function syncKaitenWithForce(a: Account, force: boolean) {
  if (!force) {
    const cursor = await db.cursors.get(key(a.id, "Kaiten"));
    if (cursor && cursor.next > Date.now()) return;
  }
  await service(
    a,
    async (token) => {
      // Keep service() responsible for retry bookkeeping while the sync body uses the token.
      await syncKaitenBody(a, token);
    },
    force,
  );
}

async function syncKaitenBody(a: Account, token: string) {
  let taskAccount = a;
  if (!a.profile.kaitenId.trim()) {
    const user = await kaiten.currentUser(a, token);
    taskAccount = {
      ...a,
      profile: { ...a.profile, kaitenId: String(user.id) },
    };
    await db.accounts.update(a.id, { "profile.kaitenId": String(user.id) });
  }
  const boards = await kaiten.boards(a, token);
  await db.boards.bulkPut(boards);
  const [cards, completed] = await Promise.all([
    kaiten.myActiveCards(a, token, taskAccount.profile.kaitenId),
    kaiten.myCompletedCards(a, token, taskAccount.profile.kaitenId),
  ]);
  const previous = await db.cards.where("accountId").equals(a.id).toArray();
  await db.transaction("rw", db.cards, async () => {
    await db.cards.where("accountId").equals(a.id).delete();
    await db.cards.bulkPut(cards);
  });
  await syncWorkStatus(a, token, [...cards, ...completed], previous);
  const synchronizedCards = await db.cards
    .where("accountId")
    .equals(a.id)
    .toArray();
  const old = new Map(previous.map((card) => [card.id, card]));
  const completedAt = Date.now();
  for (const card of completed) {
    const before = old.get(card.id);
    if (before && !before.done) {
      const day = new Date(completedAt).toLocaleDateString("en-CA");
      const completionKey = key(a.id, `kaiten-completed:${card.id}:${day}`);
      if (!(await db.kaitenCompletions.get(completionKey)))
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
  for (const card of synchronizedCards) {
    if (!kaiten.isMyTask(taskAccount, card)) continue;
    if (!card.done && card.due && Date.parse(card.due) < Date.now())
      await notify(
        a,
        `overdue:${card.id}:${card.due}`,
        "Просроченная задача Kaiten",
        card.id,
      );
    const before = old.get(card.id);
    if (
      before &&
      (before.columnId !== card.columnId ||
        before.due !== card.due ||
        before.blocked !== card.blocked)
    )
      await notify(
        a,
        `change:${card.id}:${card.columnId}:${card.due}:${card.blocked}`,
        "Изменена задача Kaiten",
        card.id,
      );
  }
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
export async function tick() {
  for (const account of await db.accounts.toArray()) {
    await plannerReminders(account);
  }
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
