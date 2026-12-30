import Dexie from "dexie";
import { useEffect, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "../database";
import { confirmAction } from "../platform";
import type { PlannerTimeEntry } from "../types";

const duration = (entry: PlannerTimeEntry, now: number) =>
  entry.source === "manual"
    ? entry.durationMs || 0
    : Math.max(0, (entry.endedAt || now) - entry.startedAt);

const formatDuration = (milliseconds: number) => {
  const minutes = Math.floor(milliseconds / 60000);
  const hours = Math.floor(minutes / 60);
  return hours
    ? `${hours} ч ${String(minutes % 60).padStart(2, "0")} мин`
    : `${minutes} мин`;
};

export function PlannerTimeTracker({
  accountId,
  taskKey,
}: {
  accountId: string;
  taskKey: string;
}) {
  const entries =
    useLiveQuery(
      () =>
        db.plannerTimeEntries
          .where("[accountId+taskKey+startedAt]")
          .between(
            [accountId, taskKey, Dexie.minKey],
            [accountId, taskKey, Dexie.maxKey],
          )
          .toArray(),
      [accountId, taskKey],
    ) || [];
  const [now, setNow] = useState(Date.now());
  const [manualMinutes, setManualMinutes] = useState("");
  const [editingKey, setEditingKey] = useState("");
  const [editMinutes, setEditMinutes] = useState("");
  const running = entries.find(
    (entry) => entry.source === "timer" && !entry.endedAt,
  );
  const total = entries.reduce((sum, entry) => sum + duration(entry, now), 0);

  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [!!running]);

  async function toggleTimer() {
    const stamp = Date.now();
    if (running) {
      await db.plannerTimeEntries.update(running.key, { endedAt: stamp });
      setNow(stamp);
      return;
    }
    const active = await db.plannerTimeEntries
      .where("accountId")
      .equals(accountId)
      .filter((entry) => entry.source === "timer" && !entry.endedAt)
      .toArray();
    if (active.some((entry) => entry.taskKey !== taskKey)) {
      const accepted = await confirmAction(
        "Сейчас запущен таймер другой задачи. Остановить его и запустить таймер для этой?",
      );
      if (!accepted) return;
    }
    await db.transaction("rw", db.plannerTimeEntries, async () => {
      const current = await db.plannerTimeEntries
        .where("accountId")
        .equals(accountId)
        .filter((entry) => entry.source === "timer" && !entry.endedAt)
        .toArray();
      for (const entry of current)
        await db.plannerTimeEntries.update(entry.key, { endedAt: stamp });
      await db.plannerTimeEntries.add({
        key: crypto.randomUUID(),
        accountId,
        taskKey,
        startedAt: stamp,
        source: "timer",
      });
    });
    setNow(stamp);
  }

  async function addManual(event: React.FormEvent) {
    event.preventDefault();
    const minutes = Number(manualMinutes);
    if (!Number.isFinite(minutes) || minutes <= 0) return;
    const stamp = Date.now();
    await db.plannerTimeEntries.add({
      key: crypto.randomUUID(),
      accountId,
      taskKey,
      startedAt: stamp,
      durationMs: Math.round(minutes * 60000),
      source: "manual",
    });
    setManualMinutes("");
  }

  async function saveCorrection(entry: PlannerTimeEntry) {
    const minutes = Number(editMinutes);
    if (!Number.isFinite(minutes) || minutes < 0) return;
    if (entry.source === "manual") {
      await db.plannerTimeEntries.update(entry.key, {
        durationMs: Math.round(minutes * 60000),
      });
    } else if (entry.endedAt) {
      await db.plannerTimeEntries.update(entry.key, {
        endedAt: entry.startedAt + Math.round(minutes * 60000),
      });
    }
    setEditingKey("");
  }

  return (
    <details className="planner-time-tracker">
      <summary>
        <span>Учёт времени</span>
        <strong>{formatDuration(total)}</strong>
        {running && <span className="time-running">Идёт</span>}
      </summary>
      <div className="planner-time-body">
        <button
          type="button"
          className={running ? "" : "primary"}
          onClick={() => void toggleTimer()}
        >
          {running ? "Остановить таймер" : "Запустить таймер"}
        </button>
        <form
          className="planner-time-manual"
          onSubmit={(event) => void addManual(event)}
        >
          <label>
            Добавить время, мин
            <input
              aria-label="Добавить время, минуты"
              type="number"
              min="1"
              step="1"
              value={manualMinutes}
              onChange={(event) => setManualMinutes(event.target.value)}
              placeholder="Минуты"
            />
          </label>
          <button
            type="submit"
            disabled={!manualMinutes || Number(manualMinutes) <= 0}
          >
            Добавить
          </button>
        </form>
        {entries.length > 0 && (
          <ul className="planner-time-entries">
            {[...entries]
              .sort((a, b) => b.startedAt - a.startedAt)
              .map((entry) => (
                <li key={entry.key}>
                  <span>
                    {new Date(entry.startedAt).toLocaleString("ru-RU", {
                      day: "numeric",
                      month: "short",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}{" "}
                    · {formatDuration(duration(entry, now))}
                    {entry === running ? " · сейчас" : ""}
                  </span>
                  {editingKey === entry.key ? (
                    <>
                      <input
                        aria-label="Исправленное время, минуты"
                        type="number"
                        min="0"
                        value={editMinutes}
                        onChange={(event) => setEditMinutes(event.target.value)}
                      />
                      <button
                        type="button"
                        onClick={() => void saveCorrection(entry)}
                      >
                        Сохранить
                      </button>
                      <button type="button" onClick={() => setEditingKey("")}>
                        Отмена
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        disabled={entry === running}
                        onClick={() => {
                          setEditingKey(entry.key);
                          setEditMinutes(
                            String(Math.round(duration(entry, now) / 60000)),
                          );
                        }}
                      >
                        Исправить
                      </button>
                      <button
                        type="button"
                        disabled={entry === running}
                        aria-label="Удалить запись времени"
                        onClick={() =>
                          void db.plannerTimeEntries.delete(entry.key)
                        }
                      >
                        Удалить
                      </button>
                    </>
                  )}
                </li>
              ))}
          </ul>
        )}
      </div>
    </details>
  );
}
