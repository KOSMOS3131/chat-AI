import { db, key } from "../database";
import * as kaiten from "../integrations/kaiten";
import { secret } from "../security";
import type { Account, Card, PlannerTask, PlannerTimeEntry } from "../types";
import { getBotSettings } from "./bot-settings";
import { notify } from "../notifications";

const cardIdFor = (task: PlannerTask) =>
  task.createdCardId || task.kaitenCardId;
const localDate = (time: number) => {
  const date = new Date(time);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};
const durationMs = (entry: PlannerTimeEntry, now = Date.now()) =>
  entry.source === "manual" || entry.source === "kaiten"
    ? entry.durationMs || 0
    : Math.max(0, (entry.endedAt || now) - entry.startedAt);
const timeLogMinutes = (entry: PlannerTimeEntry) =>
  Math.floor(durationMs(entry) / 60_000);

function workColumn(
  board: { columns: { id: number; name: string }[] } | undefined,
) {
  return board?.columns.find((column) =>
    /в\s*работе|работает|выполня|in[ -]?progress|doing|active/i.test(
      column.name,
    ),
  );
}
function returnColumn(
  board: { columns: { id: number; name: string }[] } | undefined,
  current: number,
) {
  return (
    board?.columns.find(
      (column) =>
        column.id !== current &&
        /queue|queued|backlog|очеред|входящ|новые|to do|todo/i.test(
          column.name,
        ),
    )?.id || board?.columns.find((column) => column.id !== current)?.id
  );
}

async function credentials(accountId: string) {
  const account = await db.accounts.get(accountId);
  if (!account?.kaiten) return undefined;
  const token = await secret(accountId, "kaiten");
  if (!token) return undefined;
  return { account, token };
}

async function pushTimeEntry(
  account: Account,
  token: string,
  task: PlannerTask,
  entry: PlannerTimeEntry,
) {
  const cardId = cardIdFor(task);
  if (
    !cardId ||
    entry.source === "kaiten" ||
    timeLogMinutes(entry) < 1 ||
    (!entry.endedAt && entry.source === "timer")
  )
    return;
  const marker = `AI Chat Manager time entry ${entry.key}`;
  const input = {
    time_spent: timeLogMinutes(entry),
    for_date: localDate(entry.endedAt || entry.startedAt),
    comment: [entry.note?.trim(), marker].filter(Boolean).join(" · "),
  };
  try {
    const existing = entry.kaitenLogId
      ? undefined
      : (await kaiten.timeLogs(account, token, cardId)).find((log) =>
          log.comment?.includes(marker),
        );
    const saved = entry.kaitenLogId
      ? await kaiten.updateTimeLog(
          account,
          token,
          cardId,
          entry.kaitenLogId,
          input,
        )
      : existing || (await kaiten.addTimeLog(account, token, cardId, input));
    await db.plannerTimeEntries.update(entry.key, {
      kaitenCardId: cardId,
      kaitenLogId: saved.id,
      syncError: "",
    });
  } catch (error) {
    await db.plannerTimeEntries.update(entry.key, {
      syncError:
        error instanceof Error
          ? error.message
          : "Не удалось передать время в Kaiten",
    });
  }
}

export async function syncPlannerTime(
  account: Account,
  token: string,
  pushLocalEntries = true,
) {
  const tasks = await db.plannerTasks
    .where("accountId")
    .equals(account.id)
    .toArray();
  const entries = await db.plannerTimeEntries
    .where("accountId")
    .equals(account.id)
    .toArray();
  for (const task of tasks) {
    const cardId = cardIdFor(task);
    if (!cardId) continue;
    if (pushLocalEntries) {
      for (const entry of entries.filter((item) => item.taskKey === task.key)) {
        if (entry.source !== "kaiten")
          await pushTimeEntry(account, token, task, entry);
      }
    }
    try {
      const remote = await kaiten.timeLogs(account, token, cardId);
      const remoteIds = new Set(remote.map((log) => log.id));
      const local = await db.plannerTimeEntries
        .where("taskKey")
        .equals(task.key)
        .toArray();
      for (const log of remote) {
        const existing = local.find((entry) => entry.kaitenLogId === log.id);
        const onDate = new Date(
          `${log.for_date.slice(0, 10)}T12:00:00`,
        ).getTime();
        const fields = {
          kaitenCardId: cardId,
          kaitenLogId: log.id,
          startedAt: onDate,
          durationMs: log.time_spent * 60_000,
          endedAt: onDate + log.time_spent * 60_000,
          note: log.comment || "",
          syncError: "",
        };
        if (existing && existing.source !== "kaiten")
          await db.plannerTimeEntries.update(existing.key, {
            kaitenCardId: cardId,
            kaitenLogId: log.id,
            syncError: "",
          });
        else if (existing)
          await db.plannerTimeEntries.update(existing.key, fields);
        else
          await db.plannerTimeEntries.add({
            key: `${account.id}:kaiten-time:${cardId}:${log.id}`,
            accountId: account.id,
            taskKey: task.key,
            source: "kaiten",
            ...fields,
          });
      }
      for (const entry of local) {
        if (
          entry.source === "kaiten" &&
          entry.kaitenLogId &&
          !remoteIds.has(entry.kaitenLogId)
        )
          await db.plannerTimeEntries.delete(entry.key);
        else if (
          entry.source !== "kaiten" &&
          entry.kaitenLogId &&
          !remoteIds.has(entry.kaitenLogId)
        )
          await db.plannerTimeEntries.update(entry.key, {
            kaitenLogId: undefined,
          });
      }
    } catch (error) {
      console.warn(
        "Kaiten time logs sync failed",
        error instanceof Error ? error.message : error,
      );
    }
  }
}

export async function syncTimeEntry(
  accountId: string,
  taskKey: string,
  entryKey: string,
) {
  const auth = await credentials(accountId);
  const [task, entry] = await Promise.all([
    db.plannerTasks.get(taskKey),
    db.plannerTimeEntries.get(entryKey),
  ]);
  if (auth && task && entry)
    await pushTimeEntry(auth.account, auth.token, task, entry);
}

export async function saveTimeEntry(
  accountId: string,
  entry: PlannerTimeEntry,
) {
  if (timeLogMinutes(entry) < 1) return;
  const auth = await credentials(accountId);
  const task = await db.plannerTasks.get(entry.taskKey);
  const cardId = entry.kaitenCardId || (task ? cardIdFor(task) : undefined);
  if (auth && task && cardId && entry.kaitenLogId) {
    try {
      await kaiten.updateTimeLog(
        auth.account,
        auth.token,
        cardId,
        entry.kaitenLogId,
        {
          time_spent: timeLogMinutes(entry),
          for_date: localDate(entry.endedAt || entry.startedAt),
          comment:
            [
              entry.note?.trim(),
              entry.source === "kaiten"
                ? undefined
                : `AI Chat Manager time entry ${entry.key}`,
            ]
              .filter(Boolean)
              .join(" · ") || null,
        },
      );
      await db.plannerTimeEntries.update(entry.key, { syncError: "" });
    } catch (error) {
      await db.plannerTimeEntries.update(entry.key, {
        syncError:
          error instanceof Error
            ? error.message
            : "Не удалось обновить время в Kaiten",
      });
    }
  } else {
    await syncTimeEntry(accountId, entry.taskKey, entry.key);
  }
}

export async function deleteTimeEntry(
  accountId: string,
  entry: PlannerTimeEntry,
) {
  const auth = await credentials(accountId);
  const task = await db.plannerTasks.get(entry.taskKey);
  const cardId = entry.kaitenCardId || (task ? cardIdFor(task) : undefined);
  if (entry.kaitenLogId) {
    if (!auth || !cardId)
      throw new Error(
        "Подключите Kaiten, чтобы удалить связанную запись времени",
      );
    await kaiten.deleteTimeLog(
      auth.account,
      auth.token,
      cardId,
      entry.kaitenLogId,
    );
  }
  await db.plannerTimeEntries.delete(entry.key);
}

async function endRunningTimer(
  accountId: string,
  taskKey: string,
  now: number,
  syncToKaiten = true,
) {
  const running = await db.plannerTimeEntries
    .where("taskKey")
    .equals(taskKey)
    .filter((entry) => entry.source === "timer" && !entry.endedAt)
    .first();
  if (!running) return undefined;
  await db.plannerTimeEntries.update(running.key, { endedAt: now });
  const auth = await credentials(accountId);
  const task = await db.plannerTasks.get(taskKey);
  if (syncToKaiten && auth && task)
    await pushTimeEntry(auth.account, auth.token, task, {
      ...running,
      endedAt: now,
    });
  return running;
}

export async function startPlannerTimer(
  accountId: string,
  taskKey: string,
  now = Date.now(),
  options: {
    movePreviousCardBack?: boolean;
    updateKaitenCard?: boolean;
    syncToKaiten?: boolean;
  } = {},
) {
  const task = await db.plannerTasks.get(taskKey);
  if (!task) throw new Error("Задача планировщика не найдена");
  const auth = await credentials(accountId);
  const cardId = cardIdFor(task);
  if (auth && cardId && options.updateKaitenCard !== false) {
    const cardKey = key(accountId, cardId);
    const card =
      (await db.cards.get(cardKey)) ||
      (await kaiten.card(auth.account, auth.token, cardId));
    const board = await db.boards.get(key(accountId, card.boardId));
    if (card && card.state !== 2) {
      const target = workColumn(board);
      if (!target)
        throw new Error(
          `В доске нет колонки «В работе» для карточки #${cardId}`,
        );
      const moved = await kaiten.updateCard(auth.account, auth.token, cardId, {
        board_id: card.boardId,
        column_id: target.id,
      });
      await db.cards.put(moved);
      task.workReturnColumnId = task.workReturnColumnId ?? card.columnId;
      task.columnId = moved.columnId;
      task.lastKaitenState = moved.state;
    } else if (card && !task.workReturnColumnId) {
      const returnColumnId =
        task.columnId !== card.columnId
          ? task.columnId
          : returnColumn(board, card.columnId);
      task.columnId = card.columnId;
      task.lastKaitenState = card.state;
      task.workReturnColumnId = returnColumnId;
    }
  }

  const running = await db.plannerTimeEntries
    .where("accountId")
    .equals(accountId)
    .filter((entry) => entry.source === "timer" && !entry.endedAt)
    .toArray();
  for (const entry of running) {
    if (entry.taskKey !== taskKey)
      await stopPlannerTimer(accountId, entry.taskKey, {
        now,
        moveCardBack: options.movePreviousCardBack !== false,
        syncToKaiten: options.syncToKaiten,
      });
  }
  if (!running.some((entry) => entry.taskKey === taskKey)) {
    await db.plannerTimeEntries.add({
      key: crypto.randomUUID(),
      accountId,
      taskKey,
      startedAt: now,
      source: "timer",
      ...(cardId ? { kaitenCardId: cardId } : {}),
    });
  }
  task.updatedAt = now;
  await db.plannerTasks.put(task);
}

export async function stopPlannerTimer(
  accountId: string,
  taskKey: string,
  options: {
    now?: number;
    moveCardBack?: boolean;
    syncToKaiten?: boolean;
  } = {},
) {
  const now = options.now ?? Date.now();
  const ended = await endRunningTimer(
    accountId,
    taskKey,
    now,
    options.syncToKaiten,
  );
  const task = await db.plannerTasks.get(taskKey);
  if (!task || !options.moveCardBack || !task.workReturnColumnId)
    return !!ended;
  const cardId = cardIdFor(task);
  const auth = await credentials(accountId);
  if (!cardId || !auth) return !!ended;
  const card =
    (await db.cards.get(key(accountId, cardId))) ||
    (await kaiten.card(auth.account, auth.token, cardId));
  if (card?.state === 2) {
    const moved = await kaiten.updateCard(auth.account, auth.token, cardId, {
      board_id: card.boardId,
      column_id: task.workReturnColumnId,
    });
    await db.cards.put(moved);
    task.columnId = moved.columnId;
    task.lastKaitenState = moved.state;
  } else if (card) {
    task.columnId = card.columnId;
    task.lastKaitenState = card.state;
  }
  delete task.workReturnColumnId;
  task.updatedAt = now;
  await db.plannerTasks.put(task);
  return !!ended;
}

export async function syncWorkStatus(
  account: Account,
  token: string,
  currentCards: Card[],
  previousCards: Card[],
) {
  const autoStartStop = (await getBotSettings(account.id)).enabled["work-sync"];
  const previous = new Map(previousCards.map((card) => [card.id, card]));
  let tasks = await db.plannerTasks
    .where("accountId")
    .equals(account.id)
    .toArray();
  for (const card of currentCards) {
    let task = tasks.find((item) => cardIdFor(item) === card.id);
    const before = previous.get(card.id);
    const priorState = task?.lastKaitenState ?? before?.state;
    const enteredWork =
      card.state === 2 &&
      (priorState !== 2 || task?.lastKaitenState === undefined);
    let newlyLinked = false;
    if (!task && card.state === 2 && autoStartStop) {
      task = {
        key: `${account.id}:${crypto.randomUUID()}`,
        accountId: account.id,
        id: crypto.randomUUID(),
        title: card.title,
        description: card.description,
        due: card.due.slice(0, 10),
        boardId: card.boardId,
        columnId: before?.columnId ?? card.columnId,
        workReturnColumnId:
          before?.columnId ??
          returnColumn(
            await db.boards.get(key(account.id, card.boardId)),
            card.columnId,
          ),
        kaitenCardId: card.id,
        state: "draft",
        updatedAt: Date.now(),
      };
      await db.plannerTasks.add(task);
      tasks = [...tasks, task];
      newlyLinked = true;
    }
    if (!task) continue;
    const remoteTitle = task.createdCardId
      ? card.title.replace(new RegExp(`^#${card.id}\\s*`), "")
      : card.title;
    const remoteDue = card.due.slice(0, 10);
    const taskFieldsChanged =
      task.title !== remoteTitle ||
      task.description !== card.description ||
      task.due !== remoteDue ||
      task.boardId !== card.boardId;
    if (taskFieldsChanged) {
      task.title = remoteTitle;
      task.description = card.description;
      task.due = remoteDue;
      task.boardId = card.boardId;
    }
    if ((enteredWork || newlyLinked) && autoStartStop) {
      task.workReturnColumnId =
        before?.columnId ??
        task.workReturnColumnId ??
        returnColumn(
          await db.boards.get(key(account.id, card.boardId)),
          card.columnId,
        );
      task.completedAt = undefined;
      await db.plannerTasks.put({
        ...task,
        columnId: card.columnId,
        updatedAt: Date.now(),
      });
      await db.cards.put(card);
      try {
        await startPlannerTimer(account.id, task.key, Date.now(), {
          movePreviousCardBack: false,
          updateKaitenCard: false,
          syncToKaiten: false,
        });
        task.lastKaitenState = card.state;
        await db.plannerTasks.update(task.key, { lastKaitenState: card.state });
        const time = Date.now();
        const message = `Бот запустил таймер: ${task.title}`;
        await db.plannerBotRuns.put({
          key: key(
            account.id,
            `planner-bot:work-sync:${card.id}:start:${time}`,
          ),
          accountId: account.id,
          botId: "work-sync",
          taskKey: task.key,
          time,
          message,
        });
        await notify(
          account,
          `planner-bot:work-sync:${card.id}:start:${time}`,
          message,
          card.id,
        );
      } catch (error) {
        await db.plannerTasks.update(task.key, {
          lastKaitenState: task.lastKaitenState,
        });
        const time = Date.now();
        const message = `Не удалось запустить таймер для «${task.title}»: ${error instanceof Error ? error.message : "ошибка"}`;
        await db.plannerBotRuns.put({
          key: key(
            account.id,
            `planner-bot:work-sync:${card.id}:error:${time}`,
          ),
          accountId: account.id,
          botId: "work-sync",
          taskKey: task.key,
          time,
          message,
        });
        await notify(
          account,
          `planner-bot:work-sync:${card.id}:error:${time}`,
          message,
          card.id,
        );
      }
    } else if (priorState === 2 && card.state !== 2) {
      const stopped = autoStartStop
        ? await stopPlannerTimer(account.id, task.key, {
            moveCardBack: false,
            syncToKaiten: false,
          })
        : false;
      task.columnId = card.columnId;
      delete task.workReturnColumnId;
      task.updatedAt = Date.now();
      task.completedAt =
        card.state === 3 ? task.completedAt || Date.now() : undefined;
      if (autoStartStop) task.lastKaitenState = card.state;
      await db.plannerTasks.put(task);
      if (stopped) {
        const time = Date.now();
        const message = `Бот остановил таймер: ${task.title}`;
        await db.plannerBotRuns.put({
          key: key(account.id, `planner-bot:work-sync:${card.id}:stop:${time}`),
          accountId: account.id,
          botId: "work-sync",
          taskKey: task.key,
          time,
          message,
        });
        await notify(
          account,
          `planner-bot:work-sync:${card.id}:stop:${time}`,
          message,
          card.id,
        );
      }
    } else if (
      taskFieldsChanged ||
      task.columnId !== card.columnId ||
      (task.completedAt && card.state !== 3)
    ) {
      task.columnId = card.columnId;
      if (card.state !== 3) task.completedAt = undefined;
      if (autoStartStop) task.lastKaitenState = card.state;
      task.updatedAt = Date.now();
      await db.plannerTasks.put(task);
    } else if (autoStartStop && task.lastKaitenState !== card.state) {
      task.lastKaitenState = card.state;
      await db.plannerTasks.put(task);
    }
  }
  await syncPlannerTime(account, token, false);
}
