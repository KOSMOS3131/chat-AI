import { db, key } from "../database";
import { notify } from "../notifications";
import type { Account, PlannerBotId, PlannerTask } from "../types";
import { startPlannerTimer } from "./kaiten-sync";
import { getBotSettings } from "./bot-settings";

async function once(
  accountId: string,
  botId: PlannerBotId,
  runId: string,
  message: string,
  taskKey?: string,
) {
  const runKey = key(accountId, `planner-bot:${botId}:${runId}`);
  if (await db.plannerBotRuns.get(runKey)) return false;
  await db.plannerBotRuns.add({
    key: runKey,
    accountId,
    botId,
    taskKey,
    time: Date.now(),
    message,
  });
  return true;
}

const localDay = (time: number) => {
  const date = new Date(time);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};
const localTime = (time: number) => {
  const date = new Date(time);
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
};

function dateInTimezone(time: number, timezone: string) {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(new Date(time));
    const part = (type: Intl.DateTimeFormatPartTypes) =>
      parts.find((item) => item.type === type)?.value ?? "";
    return `${part("year")}-${part("month")}-${part("day")}`;
  } catch {
    return localDay(time);
  }
}

function dayOffset(date: string, offset: number) {
  const [year, month, day] = date.split("-").map(Number);
  const result = new Date(Date.UTC(year, month - 1, day + offset));
  return `${result.getUTCFullYear()}-${String(result.getUTCMonth() + 1).padStart(2, "0")}-${String(result.getUTCDate()).padStart(2, "0")}`;
}

export async function runPlannerBots(account: Account, now = Date.now()) {
  const settings = await getBotSettings(account.id);
  const tasks = await db.plannerTasks
    .where("accountId")
    .equals(account.id)
    .toArray();
  const active = await db.plannerTimeEntries
    .where("accountId")
    .equals(account.id)
    .filter((entry) => entry.source === "timer" && !entry.endedAt)
    .first();

  if (settings.enabled["day-start"]) {
    let activeTimers = await db.plannerTimeEntries
      .where("accountId")
      .equals(account.id)
      .filter((entry) => entry.source === "timer" && !entry.endedAt)
      .toArray();
    for (const task of tasks) {
      const start = task.plannedStartAt;
      if (
        task.completedAt ||
        !start ||
        localDay(start) !== localDay(now) ||
        now < start ||
        now - start > 8 * 60 * 60_000
      )
        continue;
      if (activeTimers.some((entry) => entry.taskKey === task.key)) continue;
      let message: string;
      if (now - start > 5 * 60_000) {
        message = `Пропущено время старта «${task.title}». Проверьте задачу и запустите таймер вручную, если ещё работаете над ней.`;
      } else if (activeTimers.length > 0) {
        const currentTask = tasks.find(
          (item) => item.key === activeTimers[0].taskKey,
        );
        message = `Не запустил «${task.title}»: уже идёт таймер${currentTask ? ` задачи «${currentTask.title}»` : " другой задачи"}. Остановите его или переключите задачу вручную.`;
      } else {
        try {
          await startPlannerTimer(account.id, task.key, now, {
            movePreviousCardBack: false,
            updateKaitenCard: false,
            syncToKaiten: false,
          });
          message = `Бот запустил таймер: ${task.title}`;
          activeTimers = await db.plannerTimeEntries
            .where("accountId")
            .equals(account.id)
            .filter((entry) => entry.source === "timer" && !entry.endedAt)
            .toArray();
        } catch (error) {
          message = `Не запустил «${task.title}»: ${error instanceof Error ? error.message : "ошибка"}`;
        }
      }
      if (
        await once(account.id, "day-start", String(start), message, task.key)
      ) {
        await notify(account, `planner-bot:day-start:${start}`, message);
      }
    }
  }

  if (settings.enabled["task-switch"]) {
    const next = tasks
      .filter(
        (task) =>
          !task.completedAt && task.plannedStartAt && task.plannedStartAt > now,
      )
      .sort((a, b) => a.plannedStartAt! - b.plannedStartAt!)[0];
    if (
      next &&
      next.plannedStartAt! - now <= settings.switchLeadMinutes * 60_000 &&
      active?.taskKey !== next.key
    ) {
      const message = `Через ${settings.switchLeadMinutes} мин: «${next.title}»`;
      const id = `${next.key}:${next.plannedStartAt}`;
      if (await once(account.id, "task-switch", id, message, next.key))
        await notify(account, `planner-bot:task-switch:${id}`, message);
    }
  }

  if (settings.enabled.overrun && active) {
    const task = tasks.find((item) => item.key === active.taskKey);
    if (task?.estimatedMinutes) {
      const threshold =
        task.estimatedMinutes * (1 + settings.overrunPercent / 100) * 60_000;
      if (now - active.startedAt >= threshold) {
        const message = `Задача «${task.title}» дольше оценки на ${settings.overrunPercent}%. Пересмотреть план?`;
        if (await once(account.id, "overrun", active.key, message, task.key))
          await notify(account, `planner-bot:overrun:${active.key}`, message);
      }
    }
  }

  if (settings.enabled["day-summary"]) {
    const schedule = account.profile.schedule.match(
      /(\d{2}:\d{2})\s*[-–—]\s*(\d{2}:\d{2})/,
    );
    if (schedule) {
      const end = schedule[2];
      const current = localTime(now);
      if (current >= end && current <= addMinutes(end, 5)) {
        const dayStart = new Date(now);
        dayStart.setHours(0, 0, 0, 0);
        const entries = await db.plannerTimeEntries
          .where("accountId")
          .equals(account.id)
          .toArray();
        const duration = entries.reduce((sum, entry) => {
          if (
            entry.startedAt < dayStart.getTime() ||
            entry.startedAt >= dayStart.getTime() + 86_400_000
          )
            return sum;
          return (
            sum +
            (entry.source === "manual"
              ? entry.durationMs || 0
              : (entry.endedAt || now) - entry.startedAt)
          );
        }, 0);
        const completed = tasks.filter(
          (task) => task.completedAt && task.completedAt >= dayStart.getTime(),
        ).length;
        const message = `Итоги дня: ${Math.floor(duration / 3_600_000)} ч ${Math.floor((duration % 3_600_000) / 60_000)} мин в учёте, задач завершено: ${completed}.`;
        if (await once(account.id, "day-summary", localDay(now), message))
          await notify(
            account,
            `planner-bot:day-summary:${localDay(now)}`,
            message,
            undefined,
            true,
          );
      }
    }
  }

  if (settings.enabled.deadlines) {
    const today = dateInTimezone(now, account.profile.timezone);
    const leadDays = settings.deadlineLeadDays ?? 1;
    const targetDate = dayOffset(today, leadDays);
    const actionable = tasks.filter(
      (task) =>
        !task.completedAt &&
        task.due &&
        task.due <= targetDate &&
        task.due >= today,
    );
    const overdue = tasks.filter(
      (task) => !task.completedAt && task.due && task.due < today,
    );
    const items = [
      ...actionable.map((task) => ({ task, kind: "срок приближается" })),
      ...overdue.map((task) => ({ task, kind: "срок просрочен" })),
    ];
    for (const { task, kind } of items) {
      const message = `${kind}: «${task.title}»${task.due ? ` (до ${task.due})` : ""}. Проверьте срок и обновите план.`;
      const phase = task.due < today ? "overdue" : `upcoming:${leadDays}`;
      if (
        await once(
          account.id,
          "deadlines",
          `${task.key}:${task.due}:${phase}`,
          message,
          task.key,
        )
      ) {
        await notify(
          account,
          `planner-bot:deadlines:${task.key}:${task.due}:${phase}`,
          message,
        );
      }
    }
  }

  if (settings.enabled["schedule-conflicts"]) {
    const scheduled = tasks
      .filter(
        (task) =>
          !task.completedAt &&
          task.plannedStartAt &&
          task.estimatedMinutes &&
          task.estimatedMinutes > 0,
      )
      .sort((a, b) => a.plannedStartAt! - b.plannedStartAt!);
    for (let index = 0; index < scheduled.length; index += 1) {
      const first = scheduled[index];
      const firstEnd = first.plannedStartAt! + first.estimatedMinutes! * 60_000;
      for (
        let nextIndex = index + 1;
        nextIndex < scheduled.length;
        nextIndex += 1
      ) {
        const second = scheduled[nextIndex];
        if (second.plannedStartAt! >= firstEnd) break;
        const secondEnd =
          second.plannedStartAt! + second.estimatedMinutes! * 60_000;
        const overlapMinutes = Math.ceil(
          (Math.min(firstEnd, secondEnd) - second.plannedStartAt!) / 60_000,
        );
        const message = `Конфликт расписания: «${first.title}» и «${second.title}» пересекаются примерно на ${overlapMinutes} мин. Передвиньте одну задачу или скорректируйте оценки.`;
        const conflictId = `${first.key}:${first.plannedStartAt}:${first.estimatedMinutes}:${second.key}:${second.plannedStartAt}:${second.estimatedMinutes}`;
        if (
          await once(
            account.id,
            "schedule-conflicts",
            conflictId,
            message,
            first.key,
          )
        ) {
          await notify(
            account,
            `planner-bot:schedule-conflicts:${conflictId}`,
            message,
          );
        }
      }
    }
  }
}

function addMinutes(time: string, minutes: number) {
  const [hours, mins] = time.split(":").map(Number);
  const total = (hours * 60 + mins + minutes) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}
