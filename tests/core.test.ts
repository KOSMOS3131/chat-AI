import "fake-indexeddb/auto";
import { afterEach, describe, expect, it } from "vitest";
import { db, removeAccount } from "../src/database";
import { newAccount } from "../src/types";
import { tick } from "../src/monitoring/sync";
import { runPlannerBots } from "../src/planner/bots";
import { getBotSettings, saveBotSettings } from "../src/planner/bot-settings";

afterEach(async () => {
  for (const table of db.tables) await table.clear();
});

describe("Kaiten planner", () => {
  it("keeps AI usage available in the current database schema", async () => {
    const usage = {
      key: "ai-usage:today",
      accountId: "ai-usage",
      count: 1,
      estimatedCost: 0,
    };
    await db.transaction("rw", db.usage, async () => {
      await db.usage.put(usage);
    });
    expect(await db.usage.get(usage.key)).toEqual(usage);
    await db.usage.delete(usage.key);
  });

  it("notifies about due tasks and overlapping plans only once", async () => {
    const account = newAccount("planner-bots");
    account.profile.timezone = "Europe/Moscow";
    await db.accounts.add(account);
    const now = new Date("2026-12-31T12:00:00+03:00").getTime();
    const makeTask = (id: string, patch: Record<string, unknown> = {}) => ({
      key: `${account.id}:${id}`,
      accountId: account.id,
      id,
      title: id,
      description: "",
      due: "",
      boardId: 0,
      columnId: 0,
      state: "draft" as const,
      updatedAt: now,
      ...patch,
    });
    await db.plannerTasks.bulkAdd([
      makeTask("due-soon", { due: "2027-01-01" }),
      makeTask("overdue", { due: "2026-12-30" }),
      makeTask("first", {
        plannedStartAt: now + 60 * 60_000,
        estimatedMinutes: 60,
      }),
      makeTask("second", {
        plannedStartAt: now + 75 * 60_000,
        estimatedMinutes: 30,
      }),
    ]);

    await runPlannerBots(account, now);
    await runPlannerBots(account, now);

    const notices = await db.notifications
      .where("accountId")
      .equals(account.id)
      .toArray();
    expect(notices).toHaveLength(3);
    expect(notices.map((notice) => notice.title).join(" ")).toContain(
      "срок приближается",
    );
    expect(notices.map((notice) => notice.title).join(" ")).toContain(
      "срок просрочен",
    );
    expect(notices.map((notice) => notice.title).join(" ")).toContain(
      "Конфликт расписания",
    );
  });

  it("starts a planned timer using the account timezone across UTC midnight", async () => {
    const account = newAccount("planner-timezone-start");
    account.profile.timezone = "Pacific/Kiritimati";
    await db.accounts.add(account);
    const taskKey = `${account.id}:task`;
    const now = new Date("2027-01-01T23:10:00Z").getTime();
    await db.plannerTasks.add({
      key: taskKey,
      accountId: account.id,
      id: "task",
      title: "Timezone task",
      description: "",
      due: "",
      plannedStartAt: new Date("2027-01-01T23:08:00Z").getTime(),
      boardId: 0,
      columnId: 0,
      state: "draft",
      updatedAt: now,
    });
    const settings = await getBotSettings(account.id);
    await saveBotSettings({
      ...settings,
      enabled: {
        ...settings.enabled,
        "day-start": true,
        "task-switch": true,
        overrun: false,
        "day-summary": false,
        "work-sync": false,
        deadlines: false,
        "schedule-conflicts": false,
      },
    });

    await runPlannerBots(account, now);

    const timer = await db.plannerTimeEntries
      .where("taskKey")
      .equals(taskKey)
      .first();
    expect(timer?.startedAt).toBe(now);
    expect(
      (await db.plannerBotRuns.toArray()).some(
        (run) => run.botId === "task-switch",
      ),
    ).toBe(false);
  });

  it("summarizes time clipped to the account-local day", async () => {
    const account = newAccount("planner-timezone-summary");
    account.profile.timezone = "Europe/Moscow";
    account.profile.schedule = "09:00-18:00";
    await db.accounts.add(account);
    const now = new Date("2027-01-01T15:02:00Z").getTime();
    const taskKey = `${account.id}:completed`;
    await db.plannerTasks.add({
      key: taskKey,
      accountId: account.id,
      id: "completed",
      title: "Done",
      description: "",
      due: "",
      completedAt: new Date("2027-01-01T14:00:00Z").getTime(),
      boardId: 0,
      columnId: 0,
      state: "draft",
      updatedAt: now,
    });
    await db.plannerTimeEntries.add({
      key: "cross-midnight-manual",
      accountId: account.id,
      taskKey,
      startedAt: new Date("2026-12-31T20:30:00Z").getTime(),
      durationMs: 90 * 60_000,
      source: "manual",
    });
    const settings = await getBotSettings(account.id);
    await saveBotSettings({
      ...settings,
      enabled: {
        ...settings.enabled,
        "day-start": false,
        "task-switch": false,
        overrun: false,
        "day-summary": true,
        "work-sync": false,
        deadlines: false,
        "schedule-conflicts": false,
      },
    });

    await runPlannerBots(account, now);

    const notification = await db.notifications
      .where("accountId")
      .equals(account.id)
      .first();
    expect(notification?.title).toContain("1 ч 0 мин");
    expect(notification?.title).toContain("задач завершено: 1");
  });

  it("stores manual and timer time entries against a planner task", async () => {
    const account = newAccount("time-tracking");
    await db.accounts.add(account);
    const taskKey = `${account.id}:task`;
    await db.plannerTasks.add({
      key: taskKey,
      accountId: account.id,
      id: "task",
      title: "Prepare plan",
      description: "",
      due: "",
      boardId: 0,
      columnId: 0,
      state: "draft",
      updatedAt: Date.now(),
    });
    const startedAt = Date.now() - 10 * 60000;
    await db.plannerTimeEntries.add({
      key: "timer",
      accountId: account.id,
      taskKey,
      startedAt,
      endedAt: startedAt + 25 * 60000,
      source: "timer",
    });
    await db.plannerTimeEntries.add({
      key: "manual",
      accountId: account.id,
      taskKey,
      startedAt,
      durationMs: 15 * 60000,
      source: "manual",
    });
    const entries = await db.plannerTimeEntries
      .where("[accountId+taskKey+startedAt]")
      .between([account.id, taskKey, 0], [account.id, taskKey, Date.now()])
      .toArray();
    expect(entries).toHaveLength(2);
    expect(
      entries.reduce(
        (total, entry) =>
          total + (entry.durationMs || entry.endedAt! - entry.startedAt),
        0,
      ),
    ).toBe(40 * 60000);
  });

  it("delivers a planner reminder once while monitoring is disabled", async () => {
    const account = newAccount("reminder-fixture");
    account.notifications = false;
    await db.accounts.add(account);
    const task = {
      key: account.id + ":planner-reminder",
      accountId: account.id,
      id: "planner-reminder",
      title: "Review deadline",
      description: "",
      due: "",
      remindAt: Date.now() - 1000,
      boardId: 0,
      columnId: 0,
      state: "draft" as const,
      updatedAt: Date.now(),
    };
    await db.plannerTasks.add(task);
    await tick();
    await tick();
    expect(
      await db.notifications.where("accountId").equals(account.id).count(),
    ).toBe(1);
    expect(await db.plannerTasks.get(task.key)).toMatchObject({
      remindedAt: expect.any(Number),
    });
  });

  it("removes a profile and its local planner data", async () => {
    const account = newAccount("delete-profile");
    await db.accounts.add(account);
    await db.plannerTasks.add({
      key: "task",
      accountId: account.id,
      id: "task",
      title: "Task",
      description: "",
      due: "",
      boardId: 0,
      columnId: 0,
      state: "draft",
      updatedAt: Date.now(),
    });
    await db.plannerTimeEntries.add({
      key: "entry",
      accountId: account.id,
      taskKey: "task",
      startedAt: Date.now(),
      durationMs: 60000,
      source: "manual",
    });
    await removeAccount(account.id);
    expect(
      await db.plannerTasks.where("accountId").equals(account.id).count(),
    ).toBe(0);
    expect(
      await db.plannerTimeEntries.where("accountId").equals(account.id).count(),
    ).toBe(0);
  });
});
