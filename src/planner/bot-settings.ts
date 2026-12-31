import { db, key } from "../database";
import type { PlannerBotSettings } from "../types";

export const botDefaults: Omit<
  PlannerBotSettings,
  "key" | "accountId" | "updatedAt"
> = {
  enabled: {
    "day-start": true,
    "task-switch": true,
    overrun: true,
    "day-summary": true,
    "work-sync": true,
    deadlines: true,
    "schedule-conflicts": true,
  },
  switchLeadMinutes: 5,
  overrunPercent: 20,
  deadlineLeadDays: 1,
};

export async function getBotSettings(accountId: string) {
  const settingsKey = key(accountId, "planner-bots");
  const found = await db.plannerBotSettings.get(settingsKey);
  if (found)
    return { ...found, enabled: { ...botDefaults.enabled, ...found.enabled } };
  const initial: PlannerBotSettings = {
    key: settingsKey,
    accountId,
    ...botDefaults,
    updatedAt: Date.now(),
  };
  await db.plannerBotSettings.put(initial);
  return initial;
}

export async function saveBotSettings(settings: PlannerBotSettings) {
  await db.plannerBotSettings.put({ ...settings, updatedAt: Date.now() });
}
