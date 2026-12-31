import { db, key } from "../database";
import { notify } from "../notifications";
import type { Account, PlannerBotId, PlannerBotSettings, PlannerTask } from "../types";

export const botDefaults: Omit<PlannerBotSettings, "key" | "accountId" | "updatedAt"> = {
  enabled: { "day-start": true, "task-switch": true, overrun: true, "day-summary": true },
  switchLeadMinutes: 5,
  overrunPercent: 20,
};

export async function getBotSettings(accountId: string) {
  const settingsKey = key(accountId, "planner-bots");
  const found = await db.plannerBotSettings.get(settingsKey);
  if (found) return found;
  const initial: PlannerBotSettings = { key: settingsKey, accountId, ...botDefaults, updatedAt: Date.now() };
  await db.plannerBotSettings.put(initial);
  return initial;
}

export async function saveBotSettings(settings: PlannerBotSettings) {
  await db.plannerBotSettings.put({ ...settings, updatedAt: Date.now() });
}

async function once(accountId: string, botId: PlannerBotId, runId: string, message: string, taskKey?: string) {
  const runKey = key(accountId, `planner-bot:${botId}:${runId}`);
  if (await db.plannerBotRuns.get(runKey)) return false;
  await db.plannerBotRuns.add({ key: runKey, accountId, botId, taskKey, time: Date.now(), message });
  return true;
}

async function startTimer(accountId: string, task: PlannerTask, now: number) {
  return db.transaction("rw", db.plannerTimeEntries, async () => {
    const active = await db.plannerTimeEntries.where("accountId").equals(accountId)
      .filter((entry) => entry.source === "timer" && !entry.endedAt).toArray();
    if (active.some((entry) => entry.taskKey === task.key)) return "already" as const;
    if (active.length) return "busy" as const;
    await db.plannerTimeEntries.add({ key: crypto.randomUUID(), accountId, taskKey: task.key, startedAt: now, source: "timer" });
    return "started" as const;
  });
}

const localDay = (time: number) => {
  const date = new Date(time);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};
const localTime = (time: number) => {
  const date = new Date(time);
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
};

export async function runPlannerBots(account: Account, now = Date.now()) {
  const settings = await getBotSettings(account.id);
  const tasks = await db.plannerTasks.where("accountId").equals(account.id).toArray();
  const active = await db.plannerTimeEntries.where("accountId").equals(account.id)
    .filter((entry) => entry.source === "timer" && !entry.endedAt).first();

  if (settings.enabled["day-start"]) {
    for (const task of tasks) {
      const start = task.plannedStartAt;
      if (task.completedAt || !start || localDay(start) !== localDay(now) || now < start || now - start > 5 * 60_000) continue;
      const result = await startTimer(account.id, task, now);
      if (result === "already") continue;
      const message = result === "started" ? `Бот запустил таймер: ${task.title}` : `Не запустил «${task.title}»: уже работает другой таймер`;
      if (await once(account.id, "day-start", String(start), message, task.key)) {
        await notify(account, `planner-bot:day-start:${start}`, message);
      }
    }
  }

  if (settings.enabled["task-switch"]) {
    const next = tasks.filter((task) => !task.completedAt && task.plannedStartAt && task.plannedStartAt > now)
      .sort((a, b) => a.plannedStartAt! - b.plannedStartAt!)[0];
    if (next && next.plannedStartAt! - now <= settings.switchLeadMinutes * 60_000 && active?.taskKey !== next.key) {
      const message = `Через ${settings.switchLeadMinutes} мин: «${next.title}»`;
      const id = `${next.key}:${next.plannedStartAt}`;
      if (await once(account.id, "task-switch", id, message, next.key)) await notify(account, `planner-bot:task-switch:${id}`, message);
    }
  }

  if (settings.enabled.overrun && active) {
    const task = tasks.find((item) => item.key === active.taskKey);
    if (task?.estimatedMinutes) {
      const threshold = task.estimatedMinutes * (1 + settings.overrunPercent / 100) * 60_000;
      if (now - active.startedAt >= threshold) {
        const message = `Задача «${task.title}» дольше оценки на ${settings.overrunPercent}%. Пересмотреть план?`;
        if (await once(account.id, "overrun", active.key, message, task.key)) await notify(account, `planner-bot:overrun:${active.key}`, message);
      }
    }
  }

  if (settings.enabled["day-summary"]) {
    const schedule = account.profile.schedule.match(/(\d{2}:\d{2})\s*[-–—]\s*(\d{2}:\d{2})/);
    if (schedule) {
      const end = schedule[2];
      const current = localTime(now);
      if (current >= end && current <= addMinutes(end, 5)) {
        const dayStart = new Date(now);
        dayStart.setHours(0, 0, 0, 0);
        const entries = await db.plannerTimeEntries.where("accountId").equals(account.id).toArray();
        const duration = entries.reduce((sum, entry) => {
          if (entry.startedAt < dayStart.getTime() || entry.startedAt >= dayStart.getTime() + 86_400_000) return sum;
          return sum + (entry.source === "manual" ? entry.durationMs || 0 : (entry.endedAt || now) - entry.startedAt);
        }, 0);
        const completed = tasks.filter((task) => task.completedAt && task.completedAt >= dayStart.getTime()).length;
        const message = `Итоги дня: ${Math.floor(duration / 3_600_000)} ч ${Math.floor((duration % 3_600_000) / 60_000)} мин в учёте, задач завершено: ${completed}.`;
        if (await once(account.id, "day-summary", localDay(now), message)) await notify(account, `planner-bot:day-summary:${localDay(now)}`, message, undefined, true);
      }
    }
  }
}

function addMinutes(time: string, minutes: number) {
  const [hours, mins] = time.split(":").map(Number);
  const total = (hours * 60 + mins + minutes) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}
