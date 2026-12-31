import Dexie from "dexie";
import { useEffect, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "../database";
import { confirmAction } from "../platform";
import type { PlannerTimeEntry } from "../types";
import {
  deleteTimeEntry,
  saveTimeEntry,
  startPlannerTimer,
  stopPlannerTimer,
  syncTimeEntry,
} from "../planner/kaiten-sync";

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
  const [error, setError] = useState("");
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
    setError("");
    try {
      if (running) {
        await stopPlannerTimer(accountId, taskKey, {
          now: stamp,
          moveCardBack: true,
        });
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
      await startPlannerTimer(accountId, taskKey, stamp);
      setNow(stamp);
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Не удалось изменить таймер",
      );
    }
  }

  async function addManual(event: React.FormEvent) {
    event.preventDefault();
    const minutes = Number(manualMinutes);
    if (!Number.isFinite(minutes) || minutes <= 0) return;
    const stamp = Date.now();
    const entryKey = crypto.randomUUID();
    try {
      await db.plannerTimeEntries.add({
        key: entryKey,
        accountId,
        taskKey,
        startedAt: stamp,
        durationMs: Math.round(minutes * 60000),
        source: "manual",
      });
      await syncTimeEntry(accountId, taskKey, entryKey);
      setManualMinutes("");
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Не удалось добавить время",
      );
    }
  }

  async function saveCorrection(entry: PlannerTimeEntry) {
    const minutes = Number(editMinutes);
    if (!Number.isFinite(minutes) || minutes < 0) return;
    setError("");
    const updated =
      entry.source === "manual" || entry.source === "kaiten"
        ? { ...entry, durationMs: Math.round(minutes * 60_000) }
        : { ...entry, endedAt: entry.startedAt + Math.round(minutes * 60_000) };
    try {
      if (minutes === 0 && entry.kaitenLogId)
        await deleteTimeEntry(accountId, entry);
      else {
        await db.plannerTimeEntries.update(entry.key, updated);
        if (minutes > 0) await saveTimeEntry(accountId, updated);
      }
      setEditingKey("");
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Не удалось изменить запись времени",
      );
    }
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
        {error && <small role="status">{error}</small>}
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
                    {new Date(entry.startedAt).toLocaleString(
                      "ru-RU",
                      entry.source === "kaiten"
                        ? { day: "numeric", month: "short" }
                        : {
                            day: "numeric",
                            month: "short",
                            hour: "2-digit",
                            minute: "2-digit",
                          },
                    )}{" "}
                    · {formatDuration(duration(entry, now))}
                    {entry === running
                      ? " · сейчас"
                      : entry.source === "kaiten"
                        ? " · Kaiten"
                        : ""}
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
                          void deleteTimeEntry(accountId, entry).catch(
                            (caught) =>
                              setError(
                                caught instanceof Error
                                  ? caught.message
                                  : "Не удалось удалить запись времени в Kaiten",
                              ),
                          )
                        }
                      >
                        Удалить
                      </button>
                    </>
                  )}
                  {entry.syncError && (
                    <small role="status">Kaiten: {entry.syncError}</small>
                  )}
                </li>
              ))}
          </ul>
        )}
      </div>
    </details>
  );
}
