import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  disable as disableAutostart,
  enable as enableAutostart,
  isEnabled as isAutostartEnabled,
} from "@tauri-apps/plugin-autostart";
import { useLiveQuery } from "dexie-react-hooks";
import {
  Activity,
  CalendarDays,
  Check,
  ChevronRight,
  Clock3,
  Copy,
  ExternalLink,
  FileText,
  House,
  ListTodo,
  Plus,
  RefreshCw,
  Settings,
  Sparkles,
  Trash2,
} from "lucide-react";
import { db, removeAccount } from "../database";
import {
  newAccount,
  type Board,
  type Card,
  type Cursor,
  type PlannerTask,
  type PlannerTimeEntry,
} from "../types";
import {
  clearLegacyTelemostAuth,
  clearServiceSecret,
  grant,
  secret,
  setRememberAuthorization,
  setSecret,
} from "../security";
import { deleteVault } from "../security/vault";
import { desktop, openExternal, confirmAction, platformStorage } from "../platform";
import { useDesktopUpdates } from "../platform/updates";
import { sync as syncAccount } from "../monitoring/sync";
import * as kaiten from "../integrations/kaiten";
import { answer as askAI } from "../ai";
import { PlannerTimeTracker } from "./PlannerTimeTracker";
import { PlannerBotsPanel } from "../planner/PlannerBotsPanel";
import { getBotSettings } from "../planner/bot-settings";
import { runPlannerBots } from "../planner/bots";
import { notify } from "../notifications";
import { startPlannerTimer, stopPlannerTimer } from "../planner/kaiten-sync";
import "./style.css";

type Page = "home" | "kaiten" | "planner" | "reports" | "settings";
interface ActiveWorkday {
  date: string;
  taskKeys: string[];
  currentIndex: number;
  taskStartedAt: number;
  snoozedUntil?: number;
  endSnoozedUntil?: number;
}
interface RescheduleRow {
  task: PlannerTask;
  startAt: number;
  endAt: number;
  durationMinutes: number;
  fits: boolean;
}
const pages: [Page, string, typeof House][] = [
  ["home", "Главная", House],
  ["kaiten", "Kaiten", ListTodo],
  ["planner", "Планировщик", CalendarDays],
  ["reports", "Отчёты", FileText],
  ["settings", "Подключение", Settings],
];
const dayKey = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
const dateInTimezone = (time: number, timezone: string) => {
  try {
    return new Date(
      new Date(time).toLocaleString("en-US", { timeZone: timezone || undefined }),
    );
  } catch {
    return new Date(time);
  }
};
const timestampInTimezone = (date: string, time: string, timezone: string) => {
  const [year, month, day] = date.split("-").map(Number);
  const [hour, minute] = time.split(":").map(Number);
  const target = Date.UTC(year, month - 1, day, hour, minute);
  let timestamp = target;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const local = dateInTimezone(timestamp, timezone);
    timestamp += target - Date.UTC(
      local.getFullYear(), local.getMonth(), local.getDate(),
      local.getHours(), local.getMinutes(),
    );
  }
  return timestamp;
};
const toDateTimeLocal = (stamp: number) => {
  const date = new Date(stamp);
  return `${dayKey(date)}T${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
};
const formatTime = (milliseconds: number) => {
  const minutes = Math.floor(milliseconds / 60000);
  const hours = Math.floor(minutes / 60);
  return hours
    ? `${hours} ч ${String(minutes % 60).padStart(2, "0")} мин`
    : `${minutes} мин`;
};
const plannerTaskTitle = (task: PlannerTask) => {
  const cardId = task.createdCardId || task.kaitenCardId;
  return cardId && !task.title.startsWith(`#${cardId} `)
    ? `#${cardId} ${task.title}`
    : task.title;
};

function App() {
  const [page, setPage] = useState<Page>("home");
  const [kaitenCardView, setKaitenCardView] = useState<"assigned" | "requester">("assigned");
  const [kaitenBoardFilter, setKaitenBoardFilter] = useState("all");
  const [kaitenTextFilter, setKaitenTextFilter] = useState("");
  const [kaitenStatusFilter, setKaitenStatusFilter] = useState("active");
  const [kaitenFilterSaved, setKaitenFilterSaved] = useState(false);
  useEffect(() => {
    document.documentElement.dataset.theme =
      localStorage.getItem("theme") || "light";
  }, []);
  const accounts = useLiveQuery(() => db.accounts.toArray(), []);
  const [activeId, setActiveId] = useState(
    () => localStorage.getItem("activeAccount") || "",
  );
  const [createdInitial, setCreatedInitial] = useState(false);
  const [legacyAuthCleared, setLegacyAuthCleared] = useState(false);
  useEffect(() => {
    if (!accounts || legacyAuthCleared) return;
    setLegacyAuthCleared(true);
    void Promise.all(accounts.map((item) => clearLegacyTelemostAuth(item.id)));
  }, [accounts, legacyAuthCleared]);
  useEffect(() => {
    if (accounts && accounts.length === 0 && !createdInitial) {
      setCreatedInitial(true);
      const account = newAccount("Рабочий профиль");
      account.enabled = true;
      void db.accounts.add(account).then(() => setActiveId(account.id));
    }
  }, [accounts, createdInitial]);
  const account =
    accounts?.find((item) => item.id === activeId) || accounts?.[0];
  const id = account?.id || "";
  useEffect(() => {
    if (account) {
      setActiveId(account.id);
      localStorage.setItem("activeAccount", account.id);
      setApiUrl("");
      setToken("");
    }
  }, [account?.id]);
  const boards =
    useLiveQuery(
      () =>
        id
          ? db.boards.where("accountId").equals(id).toArray()
          : Promise.resolve([] as Board[]),
      [id],
    ) || [];
  useEffect(() => {
    if (!id) return;
    const saved = localStorage.getItem(`kaiten-list-filter:${id}`);
    if (saved) {
      try {
        const filter = JSON.parse(saved) as {
          boardId?: string;
          text?: string;
          status?: string;
        };
        setKaitenBoardFilter(filter.boardId || "all");
        setKaitenTextFilter(filter.text || "");
        setKaitenStatusFilter(filter.status || "active");
        setKaitenFilterSaved(true);
        return;
      } catch {
        localStorage.removeItem(`kaiten-list-filter:${id}`);
      }
    }
    const administration = boards.find((board) =>
      board.name.trim().toLocaleLowerCase("ru").includes("администрирование"),
    );
    setKaitenBoardFilter(administration ? String(administration.id) : "all");
    setKaitenTextFilter("");
    setKaitenStatusFilter("active");
    setKaitenFilterSaved(false);
  }, [id, boards]);
  const cards =
    useLiveQuery(
      () =>
        id
          ? db.cards.where("accountId").equals(id).toArray()
          : Promise.resolve([] as Card[]),
      [id],
    ) || [];
  const taskQuery = useLiveQuery(
      () =>
        id
          ? db.plannerTasks
              .where("accountId")
              .equals(id)
              .sortBy("updatedAt")
              .then((items) => items.reverse())
          : Promise.resolve([] as PlannerTask[]),
      [id],
    );
  const tasks = taskQuery || [];
  const timeEntries =
    useLiveQuery(
      () =>
        id
          ? db.plannerTimeEntries.where("accountId").equals(id).toArray()
          : Promise.resolve([] as PlannerTimeEntry[]),
      [id],
    ) || [];
  const activeTimers =
    useLiveQuery(
      () =>
        db.plannerTimeEntries
          .filter((entry) => entry.source === "timer" && !entry.endedAt)
          .toArray(),
      [],
    ) || [];
  const runningTimer = activeTimers.find((entry) => entry.accountId === id);
  const runningTask = tasks.find((task) => task.key === runningTimer?.taskKey);
  const plannerBotSettings = useLiveQuery(
    () => (id ? getBotSettings(id) : Promise.resolve(undefined)),
    [id],
  );
  const overrunSnoozeKey = runningTimer
    ? `planner-bot-overrun-snooze:${id}:${runningTimer.key}`
    : "";
  const overrunSnoozedUntil = overrunSnoozeKey
    ? Number(localStorage.getItem(overrunSnoozeKey) || 0)
    : 0;
  useEffect(() => {
    if (!desktop) return;
    let current = true;
    void (async () => {
      const task = runningTimer
        ? await db.plannerTasks.get(runningTimer.taskKey)
        : undefined;
      if (current) {
        await invoke("set_timer_status", {
          taskTitle: runningTimer ? task?.title || "Задача" : null,
        });
      }
    })();
    return () => {
      current = false;
    };
  }, [runningTimer?.key, runningTimer?.taskKey]);
  useEffect(() => {
    if (!desktop) return;
    let unlisten: (() => void) | undefined;
    void listen("tray-stop-timer", async () => {
      const active = await db.plannerTimeEntries
        .filter((entry) => entry.source === "timer" && !entry.endedAt)
        .first();
      if (active) {
        await stopPlannerTimer(active.accountId, active.taskKey, {
          moveCardBack: true,
        });
      }
    }).then((stopListening) => {
      unlisten = stopListening;
    });
    return () => unlisten?.();
  }, []);
  const remembered = useLiveQuery(
    () =>
      id
        ? db.rememberedAuth.get(id).then((record) => !!record?.kaiten)
        : Promise.resolve(false),
    [id],
    false,
  );
  const cursors =
    useLiveQuery(
      () =>
        id
          ? db.cursors.where("accountId").equals(id).toArray()
          : Promise.resolve([] as Cursor[]),
      [id],
    ) || [];
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [launchAtStartup, setLaunchAtStartup] = useState(false);
  const [autostartReady, setAutostartReady] = useState(!desktop);
  const [now, setNow] = useState(Date.now());
  const [apiUrl, setApiUrl] = useState("");
  const [token, setToken] = useState("");
  const [rememberToken, setRememberToken] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [due, setDue] = useState("");
  const [plannedStart, setPlannedStart] = useState("");
  const [estimatedMinutes, setEstimatedMinutes] = useState("");
  const [boardId, setBoardId] = useState(0);
  const [columnId, setColumnId] = useState(0);
  const [boardSearch, setBoardSearch] = useState("");
  const [defaultBoardId, setDefaultBoardId] = useState(0);
  const [boardDefaultsForAccount, setBoardDefaultsForAccount] = useState("");
  const [editingKey, setEditingKey] = useState("");
  const [cardComments, setCardComments] = useState<kaiten.KaitenComment[]>([]);
  const [cardCommentsLoading, setCardCommentsLoading] = useState(false);
  const [cardCommentsError, setCardCommentsError] = useState("");
  const [reportTask, setReportTask] = useState<PlannerTask | null>(null);
  const [reportRequest, setReportRequest] = useState("");
  const [reportWork, setReportWork] = useState("");
  const [reportIssues, setReportIssues] = useState("");
  const [reportResult, setReportResult] = useState("");
  const [reportAiStatus, setReportAiStatus] = useState("");
  const [weeklyReportFormat, setWeeklyReportFormat] = useState<"short" | "tasks" | "manager">("short");
  const [weeklyReportCopied, setWeeklyReportCopied] = useState(false);
  const [aiEndpointDraft, setAiEndpointDraft] = useState("https://llm-ai.inventive.ru/v1/chat/completions");
  const [aiModelDraft, setAiModelDraft] = useState("local-llm-low");
  const [aiTokenDraft, setAiTokenDraft] = useState("");
  const [aiTokenSaved, setAiTokenSaved] = useState(false);
  const [selectedDay, setSelectedDay] = useState("");
  const [homeCreateOpen, setHomeCreateOpen] = useState(false);
  const [homeCreateStep, setHomeCreateStep] = useState<"form" | "confirm">("form");
  const [homeCreateTitle, setHomeCreateTitle] = useState("");
  const [homeCreateDescription, setHomeCreateDescription] = useState("");
  const [homeCreateDue, setHomeCreateDue] = useState("");
  const [homeCreateBoardId, setHomeCreateBoardId] = useState(0);
  const [homeCreateColumnId, setHomeCreateColumnId] = useState(0);
  const [homeCreateTaskKey, setHomeCreateTaskKey] = useState("");
  const [homeCreateError, setHomeCreateError] = useState("");
  const overrunExceeded = !!(
    runningTimer &&
    runningTask?.estimatedMinutes &&
    plannerBotSettings?.enabled.overrun &&
    now >=
      runningTimer.startedAt +
        runningTask.estimatedMinutes *
          (1 + plannerBotSettings.overrunPercent / 100) *
          60_000
  );
  const overrunPromptOpen =
    overrunExceeded &&
    now >= overrunSnoozedUntil &&
    !editingKey &&
    !reportTask;
  useEffect(() => {
    if (!desktop) return;
    void isAutostartEnabled()
      .then(setLaunchAtStartup)
      .catch((error) =>
        setStatus(
          error instanceof Error
            ? error.message
            : "Не удалось прочитать настройку автозапуска",
        ),
      )
      .finally(() => setAutostartReady(true));
  }, []);
  const [plannerView, setPlannerView] = useState<"active" | "completed">("active");
  const [workdayStartDate, setWorkdayStartDate] = useState("");
  const [workdayDeferredDate, setWorkdayDeferredDate] = useState("");
  const [workdayCandidateKeys, setWorkdayCandidateKeys] = useState<string[]>([]);
  const [workdayTaskKeys, setWorkdayTaskKeys] = useState<string[]>([]);
  const [workdayStartBusy, setWorkdayStartBusy] = useState(false);
  const [activeWorkday, setActiveWorkday] = useState<ActiveWorkday | null>(null);
  const [workdayCarryKeys, setWorkdayCarryKeys] = useState<string[]>([]);
  const [idlePromptOpen, setIdlePromptOpen] = useState(false);
  const [idlePromptBusy, setIdlePromptBusy] = useState(false);
  const [reschedulePreviewOpen, setReschedulePreviewOpen] = useState(false);
  const [rescheduleRows, setRescheduleRows] = useState<RescheduleRow[]>([]);
  const [rescheduleBusy, setRescheduleBusy] = useState(false);
  const desktopUpdate = useDesktopUpdates(busy);
  useEffect(() => {
    setAiEndpointDraft(account?.ai.endpoint || "https://llm-ai.inventive.ru/v1/chat/completions");
    setAiModelDraft(account?.ai.model || "local-llm-low");
    setAiTokenDraft("");
    setAiTokenSaved(false);
    if (account?.id) void secret(account.id, "ai").then((value) => setAiTokenSaved(!!value));
  }, [account?.id]);
  useEffect(() => {
    if (!id || !boards.length || boardDefaultsForAccount === id) return;
    const savedBoardId = Number(
      localStorage.getItem(`plannerDefaultKaitenBoard:${id}`),
    );
    const defaultBoard =
      boards.find((board) => board.id === savedBoardId) || boards[0];
    setBoardId(defaultBoard.id);
    setDefaultBoardId(defaultBoard.id);
    setColumnId(defaultBoard.columns[0]?.id || 0);
    setBoardDefaultsForAccount(id);
  }, [boards, id, boardDefaultsForAccount]);
  useEffect(() => setRememberToken(remembered), [id, remembered]);

  useEffect(() => {
    if (!editingKey) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") resetForm();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [editingKey]);

  const editingTask = tasks.find((task) => task.key === editingKey);
  const editingCardId = editingTask?.createdCardId || editingTask?.kaitenCardId;
  useEffect(() => {
    let current = true;
    setCardComments([]);
    setCardCommentsError("");
    if (!editingKey || !editingCardId || !account?.kaiten) {
      setCardCommentsLoading(false);
      return () => { current = false; };
    }
    setCardCommentsLoading(true);
    void (async () => {
      try {
        const auth = await secret(id, "kaiten");
        if (!auth) throw new Error("Подключите Kaiten в настройках.");
        const result = await kaiten.comments(account, auth, editingCardId);
        if (current) setCardComments(result);
      } catch (error) {
        if (current) setCardCommentsError(
          error instanceof Error ? error.message : "Не удалось загрузить комментарии Kaiten.",
        );
      } finally {
        if (current) setCardCommentsLoading(false);
      }
    })();
    return () => { current = false; };
  }, [editingKey, editingCardId, id, account?.kaiten]);

  useEffect(() => {
    if (!homeCreateOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) closeHomeCreate();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [homeCreateOpen, busy]);

  useEffect(() => {
    if (!overrunPromptOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") snoozeOverrun();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [overrunPromptOpen, overrunSnoozeKey]);

  useEffect(() => {
    if (!account?.kaiten || !account.enabled) return;
    void syncAccount(account).catch((error) =>
      setStatus(
        error instanceof Error ? error.message : "Синхронизация не выполнена",
      ),
    );
    const timer = window.setInterval(
      () => void syncAccount(account).catch(() => undefined),
      Math.max(1, account.interval) * 60000,
    );
    return () => window.clearInterval(timer);
  }, [account?.id, account?.kaiten, account?.enabled, account?.interval]);
  useEffect(() => {
    if (!account) return;
    let running = false;
    const check = async () => {
      if (running) return;
      running = true;
      try {
        await runPlannerBots(account);
      } catch (error) {
        console.error("Planner bots failed", error);
      } finally {
        running = false;
      }
    };
    void check();
    const timer = window.setInterval(() => void check(), 15_000);
    return () => window.clearInterval(timer);
  }, [account?.id]);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  async function connectKaiten(event: React.FormEvent) {
    event.preventDefault();
    const url = apiUrl.trim() || account?.kaiten || "";
    if (!account || !url || !token.trim()) return;
    setBusy(true);
    setStatus("");
    try {
      await grant(url);
      const target = { ...account, kaiten: url.replace(/\/$/, "") };
      const user = await kaiten.currentUser(target, token.trim());
      const foundBoards = await kaiten.boards(target, token.trim());
      await setSecret(account.id, "kaiten", token.trim());
      await setRememberAuthorization(account.id, rememberToken);
      await db.accounts.update(account.id, {
        kaiten: target.kaiten,
        enabled: true,
        profile: { ...account.profile, kaitenId: String(user.id) },
        boardIds: foundBoards.map((board) => board.id),
      });
      await db.boards.bulkPut(foundBoards);
      setToken("");
      setStatus(`Kaiten подключён. Найдено досок: ${foundBoards.length}.`);
      setPage("kaiten");
    } catch (error) {
      setStatus(
        error instanceof Error ? error.message : "Не удалось подключить Kaiten",
      );
    } finally {
      setBusy(false);
    }
  }

  async function refreshKaiten() {
    if (!account?.kaiten) {
      setPage("settings");
      return;
    }
    setBusy(true);
    setStatus("Обновляю данные Kaiten…");
    try {
      await syncAccount(account, true);
      setStatus("Данные Kaiten обновлены.");
    } catch (error) {
      setStatus(
        error instanceof Error ? error.message : "Синхронизация не выполнена",
      );
    } finally {
      setBusy(false);
    }
  }

  async function connectAI() {
    if (!account) return;
    let url = aiEndpointDraft.trim().replace(/\/$/, "");
    if (/\/v1$/i.test(url)) url += "/chat/completions";
    const model = aiModelDraft.trim();
    if (!url || !model) return;
    setBusy(true);
    setStatus("");
    try {
      await grant(url);
      if (aiTokenDraft.trim()) {
        await setSecret(account.id, "ai", aiTokenDraft.trim());
        setAiTokenSaved(true);
      }
      await platformStorage.session.set({ ["ai-origin:" + account.id]: new URL(url).origin });
      await db.accounts.update(account.id, {
        ai: { ...account.ai, provider: "openai-compatible", endpoint: url, boundOrigin: new URL(url).origin, model, consent: true },
      });
      setAiTokenDraft("");
      setStatus(`Подключена модель ${model}. Можно улучшить отчёт и проверить черновик.`);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Не удалось подключить корпоративную модель.");
    } finally {
      setBusy(false);
    }
  }

  function resetForm() {
    setTitle("");
    setDescription("");
    setDue("");
    setPlannedStart("");
    setEstimatedMinutes("");
    setBoardId(0);
    setColumnId(0);
    setEditingKey("");
  }
  function snoozeOverrun() {
    if (!overrunSnoozeKey) return;
    localStorage.setItem(overrunSnoozeKey, String(Date.now() + 30 * 60_000));
    setNow(Date.now());
  }
  const reportText = [
    "Отчёт о выполненной работе",
    `Задача: ${reportTask?.title || ""}`,
    `Запрос / причина обращения: ${reportRequest.trim()}`,
    `Выполнено: ${reportWork.trim()}`,
    `Проблемы: ${reportIssues.trim()}`,
    `Результат: ${reportResult.trim()}`,
  ].join("\n\n");
  async function polishTaskReport() {
    if (!account || !reportTask || !reportRequest.trim() || !reportWork.trim() || !reportIssues.trim() || !reportResult.trim()) return;
    setBusy(true);
    setReportAiStatus("ИИ обрабатывает отчёт…");
    try {
      const source = [
        "Отчёт о выполненной работе",
        `Задача: ${reportTask.title}`,
        `Запрос / причина обращения: ${reportRequest.trim()}`,
        `Выполнено: ${reportWork.trim()}`,
        `Проблемы: ${reportIssues.trim()}`,
        `Результат: ${reportResult.trim()}`,
      ].join("\n\n");
      const result = await askAI(
        account,
        `Отредактируй следующий отчёт о работе. Сохрани все факты и структуру, исправь язык и сделай формулировки ясными, деловыми и конструктивными. Не добавляй сведений, которых нет в исходнике. Верни только JSON-объект с четырьмя строковыми полями request, work, issues и result. Значения должны содержать только улучшенный текст соответствующих полей, без названий разделов.\n\n${source}`,
        [],
        [],
      );
      if (typeof result !== "string" || !result.trim()) throw new Error("ИИ вернул пустой текст.");
      const jsonText = result.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
      const improved = JSON.parse(jsonText) as Partial<Record<"request" | "work" | "issues" | "result", unknown>>;
      if ([improved.request, improved.work, improved.issues, improved.result].some((value) => typeof value !== "string" || !value.trim())) {
        throw new Error("ИИ вернул отчёт в неожиданном формате. Попробуйте ещё раз.");
      }
      setReportRequest((improved.request as string).trim());
      setReportWork((improved.work as string).trim());
      setReportIssues((improved.issues as string).trim());
      setReportResult((improved.result as string).trim());
      setReportAiStatus("Черновик улучшен. Проверьте текст перед отправкой.");
    } catch (error) {
      setReportAiStatus(error instanceof Error ? error.message : "Не удалось улучшить отчёт с помощью ИИ.");
    } finally {
      setBusy(false);
    }
  }
  async function sendTaskReport(event: React.FormEvent) {
    event.preventDefault();
    if (!account || !reportTask || !reportRequest.trim() || !reportWork.trim() || !reportIssues.trim() || !reportResult.trim()) return;
    const cardId = reportTask.createdCardId || reportTask.kaitenCardId;
    if (!account.kaiten || !cardId) return;
    if (!(await confirmAction(`Отправить отчёт по задаче «${reportTask.title}» в Kaiten одним комментарием?`))) return;
    setBusy(true);
    try {
      const auth = await secret(id, "kaiten");
      if (!auth) throw new Error("Подключите Kaiten повторно в настройках.");
      await kaiten.addComment(account, auth, cardId, reportText);
      setReportTask(null);
      setReportRequest("");
      setReportWork("");
      setReportIssues("");
      setReportResult("");
      setStatus(`Отчёт отправлен в Kaiten, задача #${cardId}.`);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Не удалось отправить отчёт в Kaiten.");
    } finally {
      setBusy(false);
    }
  }
  async function saveTask(event: React.FormEvent, createInKaiten: boolean) {
    event.preventDefault();
    if (!account || !title.trim()) return;
    const old = tasks.find((task) => task.key === editingKey);
    const selectedColumn = boards
      .find((board) => board.id === boardId)
      ?.columns.find((column) => column.id === columnId);
    const selectedColumnIsDone = !!selectedColumn &&
      /готов|заверш|выполн|done|complete|closed/i.test(selectedColumn.name);
    const selectedColumnIsWork = !!selectedColumn &&
      /в\s*работе|работает|выполня|in[ -]?progress|doing|active/i.test(selectedColumn.name);
    const task: PlannerTask = {
      key: old?.key || `${id}:${crypto.randomUUID()}`,
      accountId: id,
      id: old?.id || crypto.randomUUID(),
      title: title.trim(),
      description: description.trim(),
      due,
      ...(plannedStart ? { plannedStartAt: new Date(plannedStart).getTime() } : {}),
      ...(estimatedMinutes ? { estimatedMinutes: Number(estimatedMinutes) } : {}),
      boardId,
      columnId,
      state: old?.state || "draft",
      updatedAt: Date.now(),
      ...(selectedColumnIsDone
        ? { completedAt: old?.completedAt || Date.now() }
        : {}),
      ...(selectedColumnIsDone
        ? { previousColumnId: old?.previousColumnId || old?.columnId }
        : {}),
      ...(old?.workReturnColumnId !== undefined
        ? { workReturnColumnId: old.workReturnColumnId }
        : {}),
      ...(old?.createdCardId ? { createdCardId: old.createdCardId } : {}),
      ...(old?.kaitenCardId ? { kaitenCardId: old.kaitenCardId } : {}),
    };
    if (
      selectedColumnIsWork && old && old.columnId !== task.columnId &&
      task.workReturnColumnId === undefined
    ) task.workReturnColumnId = old.columnId;
    if (!selectedColumnIsWork) delete task.workReturnColumnId;
    const linkedCardId = old?.createdCardId || old?.kaitenCardId;
    const kaitenFieldsChanged = !!old && (
      old.title !== task.title ||
      old.description !== task.description ||
      old.due !== task.due ||
      old.boardId !== task.boardId ||
      old.columnId !== task.columnId
    );
    const kaitenColumnChanged = !!old && old.columnId !== task.columnId;
    const syncKaiten = old && linkedCardId && account.kaiten && kaitenFieldsChanged
      ? await confirmAction(`Отправить изменения задачи «${task.title}» в Kaiten?`)
      : false;
    let remoteCard: Card | undefined;
    if (kaitenColumnChanged && linkedCardId && account.kaiten && !syncKaiten) {
      setStatus("Перенос связанной карточки отменён: изменение колонки не сохранено в планировщике.");
      return;
    }
    if (old && linkedCardId && account.kaiten && syncKaiten) {
      try {
        const auth = await secret(id, "kaiten");
        if (!auth) throw new Error("Повторно подключите Kaiten в настройках.");
        remoteCard = await kaiten.updateCard(account, auth, linkedCardId, {
          title: old.createdCardId ? `#${linkedCardId} ${task.title}` : task.title,
          description: task.description || null,
          due_date: task.due ? new Date(task.due).toISOString() : null,
          board_id: task.boardId || undefined,
          column_id: task.columnId || undefined,
        });
        await db.cards.put(remoteCard);
        setStatus(`Изменения задачи #${linkedCardId} отправлены в Kaiten.`);
      } catch (error) {
        setStatus(error instanceof Error ? error.message : "Не удалось обновить задачу в Kaiten.");
        return;
      }
    }
    if (old) await db.plannerTasks.put(task);
    else await db.plannerTasks.add(task);
    if (old && linkedCardId && remoteCard && old.columnId !== task.columnId) {
      if (remoteCard.state === 2) await startPlannerTimer(id, task.key);
      else await stopPlannerTimer(id, task.key, { moveCardBack: false });
    }
    if (old && linkedCardId && kaitenFieldsChanged && !syncKaiten) {
      setStatus("Изменения сохранены в планировщике. Kaiten не менялся.");
    }
    resetForm();
    if (createInKaiten) await createCardInKaiten(task);
  }

  async function createCardInKaiten(task: PlannerTask) {
    if (!account?.kaiten || !task.boardId || !task.columnId) {
      setStatus("Подключите Kaiten и выберите доску с колонкой.");
      return;
    }
    if (!(await confirmAction(`Создать карточку Kaiten «${task.title}»?`)))
      return;
    const auth = await secret(id, "kaiten");
    if (!auth) {
      setStatus("Повторно подключите Kaiten в настройках.");
      return;
    }
    await db.plannerTasks.update(task.key, {
      state: "creating",
      error: "",
      updatedAt: Date.now(),
    });
    try {
      const card = await kaiten.createPlannerCard(
        account,
        auth,
        task,
        boards.find((board) => board.id === task.boardId),
      );
      await db.plannerTasks.update(task.key, {
        state: "created",
        createdCardId: card.id,
        kaitenCardId: card.id,
        error: "",
        updatedAt: Date.now(),
      });
      if (card.state === 2) await startPlannerTimer(id, task.key);
      await refreshKaiten();
    } catch (error) {
      await db.plannerTasks.update(task.key, {
        state: "error",
        error:
          error instanceof Error
            ? error.message
            : "Не удалось создать карточку",
        updatedAt: Date.now(),
      });
      setStatus(
        error instanceof Error
          ? error.message
          : "Не удалось создать карточку Kaiten",
      );
    }
  }

  async function takePlannerTaskInWork(task: PlannerTask) {
    const active = await db.plannerTimeEntries
      .where("accountId")
      .equals(id)
      .filter((entry) => entry.source === "timer" && !entry.endedAt)
      .toArray();
    if (active.some((entry) => entry.taskKey !== task.key)) {
      const accepted = await confirmAction(
        "Сейчас запущен таймер другой задачи. Остановить его и взять эту задачу в работу?",
      );
      if (!accepted) return;
    }
    setBusy(true);
    try {
      await startPlannerTimer(id, task.key);
      await refreshKaiten();
      setStatus(`Задача «${task.title}» переведена в работу, таймер запущен.`);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Не удалось взять задачу в работу.");
    } finally {
      setBusy(false);
    }
  }

  function openHomeCreate() {
    if (!account?.kaiten || boards.length === 0) {
      setStatus("Подключите Kaiten и обновите список досок перед созданием задачи.");
      return;
    }
    const savedBoardId = Number(
      localStorage.getItem(`plannerDefaultKaitenBoard:${id}`),
    );
    const selectedBoard =
      boards.find((board) => board.id === savedBoardId) ||
      boards.find((board) => board.id === defaultBoardId) ||
      boards[0];
    setHomeCreateTitle("");
    setHomeCreateDescription("");
    setHomeCreateDue("");
    setHomeCreateBoardId(selectedBoard?.id || 0);
    setHomeCreateColumnId(0);
    setHomeCreateTaskKey("");
    setHomeCreateError("");
    setHomeCreateStep("form");
    setHomeCreateOpen(true);
  }

  function closeHomeCreate() {
    setHomeCreateOpen(false);
    setHomeCreateStep("form");
    setHomeCreateTitle("");
    setHomeCreateDescription("");
    setHomeCreateDue("");
    setHomeCreateBoardId(0);
    setHomeCreateColumnId(0);
    setHomeCreateTaskKey("");
    setHomeCreateError("");
  }

  async function createHomeKaitenTask() {
    if (!account || !homeCreateTitle.trim() || !homeCreateBoardId || !homeCreateColumnId) return;
    setBusy(true);
    setHomeCreateError("");
    let task: PlannerTask;
    let pendingTaskKey = homeCreateTaskKey;
    try {
      const old = homeCreateTaskKey
        ? await db.plannerTasks.get(homeCreateTaskKey)
        : undefined;
      task = {
        key: old?.key || `${id}:${crypto.randomUUID()}`,
        accountId: id,
        id: old?.id || crypto.randomUUID(),
        title: homeCreateTitle.trim(),
        description: homeCreateDescription.trim(),
        due: homeCreateDue,
        boardId: homeCreateBoardId,
        columnId: homeCreateColumnId,
        state: "creating",
        updatedAt: Date.now(),
        ...(old?.createdCardId ? { createdCardId: old.createdCardId } : {}),
        ...(old?.kaitenCardId ? { kaitenCardId: old.kaitenCardId } : {}),
      };
      if (old) await db.plannerTasks.put(task);
      else await db.plannerTasks.add(task);
      pendingTaskKey = task.key;
      setHomeCreateTaskKey(task.key);

      const auth = await secret(id, "kaiten");
      if (!auth) throw new Error("Повторно подключите Kaiten в настройках.");
      const selectedBoard = boards.find((board) => board.id === task.boardId);
      const card = await kaiten.createPlannerCard(account, auth, task, selectedBoard);
      await db.cards.put(card);
      await db.plannerTasks.update(task.key, {
        state: "created",
        createdCardId: card.id,
        kaitenCardId: card.id,
        error: "",
        updatedAt: Date.now(),
      });
      if (card.state === 2) {
        void startPlannerTimer(id, task.key).catch(() => undefined);
      }
      setStatus(`Задача #${card.id} создана в Kaiten и добавлена в планировщик.`);
      closeHomeCreate();
      void syncAccount(account, true).catch(() => undefined);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Не удалось создать задачу в Kaiten.";
      if (pendingTaskKey) {
        await db.plannerTasks.update(pendingTaskKey, {
          state: "error",
          error: message,
          updatedAt: Date.now(),
        });
      } else {
        const failedTask: PlannerTask = {
          key: `${id}:${crypto.randomUUID()}`,
          accountId: id,
          id: crypto.randomUUID(),
          title: homeCreateTitle.trim(),
          description: homeCreateDescription.trim(),
          due: homeCreateDue,
          boardId: homeCreateBoardId,
          columnId: homeCreateColumnId,
          state: "error",
          error: message,
          updatedAt: Date.now(),
        };
        await db.plannerTasks.add(failedTask);
        setHomeCreateTaskKey(failedTask.key);
      }
      setHomeCreateError(message);
      setStatus(`Не удалось создать задачу в Kaiten: ${message}`);
    } finally {
      setBusy(false);
    }
  }

  function editTask(task: PlannerTask) {
    setEditingKey(task.key);
    setTitle(task.title);
    setDescription(task.description);
    setDue(task.due);
    setPlannedStart(task.plannedStartAt ? toDateTimeLocal(task.plannedStartAt) : "");
    setEstimatedMinutes(task.estimatedMinutes ? String(task.estimatedMinutes) : "");
    setBoardId(task.boardId);
    setColumnId(task.columnId);
    if (!boards.some((board) => board.id === task.boardId) && boards[0]) {
      setBoardId(boards[0].id);
      setColumnId(boards[0].columns[0]?.id || 0);
    }
    setPage("planner");
  }
  async function deleteTask(task: PlannerTask) {
    if (
      !(await confirmAction(
        "Удалить запись планировщика? Карточка Kaiten останется без изменений.",
      ))
    )
      return;
    await db.transaction(
      "rw",
      db.plannerTasks,
      db.plannerTimeEntries,
      async () => {
        await db.plannerTasks.delete(task.key);
        await db.plannerTimeEntries.where("taskKey").equals(task.key).delete();
      },
    );
  }
  async function toggleComplete(task: PlannerTask) {
    const cardId = task.createdCardId || task.kaitenCardId;
    if (cardId && account?.kaiten) {
      const taskBoard = boards.find((board) => board.id === task.boardId);
      const doneColumn = taskBoard?.columns.find((column) =>
        /готов|заверш|выполн|done|complete|closed/i.test(column.name),
      );
      const nextDone = !task.completedAt;
      const nextColumn = nextDone
        ? doneColumn
        : taskBoard?.columns.find((column) => column.id === task.previousColumnId) ||
          taskBoard?.columns.find((column) => column.id !== doneColumn?.id);
      if (!nextColumn) {
        setStatus("Не нашёл колонку «Готово» в доске Kaiten. Откройте редактирование и выберите колонку вручную.");
        return;
      }
      try {
        const auth = await secret(id, "kaiten");
        if (!auth) throw new Error("Повторно подключите Kaiten в настройках.");
        const updatedCard = await kaiten.updateCard(account, auth, cardId, {
          board_id: task.boardId,
          column_id: nextColumn.id,
        });
        await db.cards.put(updatedCard);
      } catch (error) {
        setStatus(error instanceof Error ? error.message : "Не удалось изменить статус в Kaiten.");
        return;
      }
      await db.plannerTasks.update(task.key, {
        columnId: nextColumn.id,
        previousColumnId: nextDone ? task.columnId : undefined,
      });
    }
    await db.plannerTasks.update(task.key, {
      completedAt: task.completedAt ? undefined : Date.now(),
      updatedAt: Date.now(),
    });
    if (task.completedAt) setPlannerView("active");
  }
  async function excludeFromPlanner(task: PlannerTask) {
    await db.plannerTasks.update(task.key, {
      excludedFromPlanner: true,
      updatedAt: Date.now(),
    });
  }
  async function moveTaskToTomorrow(task: PlannerTask) {
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    await db.plannerTasks.update(task.key, {
      due: dayKey(tomorrow),
      updatedAt: Date.now(),
    });
  }
  async function addCardToPlanner(card: Card) {
    if (
      !account ||
      tasks.some(
        (task) =>
          task.kaitenCardId === card.id || task.createdCardId === card.id,
      )
    ) {
      return;
    }
    const key = `${id}:${crypto.randomUUID()}`;
    await db.plannerTasks.add({
      key,
      accountId: id,
      id: crypto.randomUUID(),
      title: card.title,
      description: card.description,
      due: card.due,
      boardId: card.boardId,
      columnId: card.columnId,
      kaitenCardId: card.id,
      state: "draft",
      updatedAt: Date.now(),
    });
  }

  const taskIsRequestedByMe = (task: PlannerTask) => {
    const card = cards.find(
      (item) => item.id === (task.createdCardId || task.kaitenCardId),
    );
    return !!(
      account?.profile.kaitenId &&
      card?.requesterId != null &&
      String(card.requesterId) === account.profile.kaitenId
    );
  };
  const plannerTasks = tasks.filter(
    (task) => !task.excludedFromPlanner && !taskIsRequestedByMe(task),
  );
  const activeTasks = plannerTasks.filter((task) => !task.completedAt);
  const accountLocalNow = dateInTimezone(now, account?.profile.timezone || "");
  const accountLocalDate = account ? dayKey(accountLocalNow) : "";
  const accountLocalTime = `${String(accountLocalNow.getHours()).padStart(2, "0")}:${String(accountLocalNow.getMinutes()).padStart(2, "0")}`;
  useEffect(() => {
    if (!account || !taskQuery || runningTimer || workdayStartDate) {
      setIdlePromptOpen(false);
      return;
    }
    const [start, end] = account.profile.schedule.match(/\d{2}:\d{2}/g) || [];
    const weekday = accountLocalNow.getDay() || 7;
    const workdays = account.profile.workdays ?? [1, 2, 3, 4, 5];
    const inWorkingHours = start && end && (start <= end
      ? accountLocalTime >= start && accountLocalTime < end
      : accountLocalTime >= start || accountLocalTime < end);
    if (!inWorkingHours || !workdays.includes(weekday)) {
      setIdlePromptOpen(false);
      return;
    }
    const snoozeKey = `planner-no-active-task-snooze:${account.id}`;
    const notificationKey = `planner-no-active-task-notified:${account.id}`;
    if (Date.now() < Number(localStorage.getItem(snoozeKey) || 0)) return;
    setIdlePromptOpen(true);
    const lastNotified = Number(localStorage.getItem(notificationKey) || 0);
    if (Date.now() - lastNotified >= 60 * 60_000) {
      localStorage.setItem(notificationKey, String(Date.now()));
      void notify(account, `planner-no-active-task:${Math.floor(Date.now() / (60 * 60_000))}`, "Нет задач в работе. Выберите задачу в Планировщике и запустите таймер.");
    }
  }, [account?.id, account?.profile.schedule, account?.profile.timezone, account?.profile.workdays, account?.notifications, taskQuery, runningTimer?.key, workdayStartDate, accountLocalTime, accountLocalNow, now]);
  useEffect(() => {
    if (!desktop) return;
    void invoke("set_task_prompt_visible", { visible: idlePromptOpen }).catch(() => undefined);
  }, [idlePromptOpen]);
  useEffect(() => {
    if (!account || !accountLocalDate || !taskQuery) {
      setActiveWorkday(null);
      return;
    }
    try {
      const activeDate =
        localStorage.getItem(`planner-active-workday:${account.id}`) || accountLocalDate;
      const saved = localStorage.getItem(
        `planner-workday-plan:${account.id}:${activeDate}`,
      );
      const plan = saved ? (JSON.parse(saved) as ActiveWorkday) : null;
      setActiveWorkday(plan || null);
      if (plan) setWorkdayStartDate("");
      setWorkdayCarryKeys(
        plan
          ? plan.taskKeys.filter((taskKey) => !tasks.find((task) => task.key === taskKey)?.completedAt)
          : [],
      );
    } catch {
      setActiveWorkday(null);
    }
  }, [account?.id, accountLocalDate, taskQuery]);
  useEffect(() => {
    if (!account || !taskQuery || workdayStartDate || activeWorkday) return;
    const [start] = account.profile.schedule.match(/\d{2}:\d{2}/g) || [];
    if (!start) return;
    const local = accountLocalNow;
    const date = `${local.getFullYear()}-${String(local.getMonth() + 1).padStart(2, "0")}-${String(local.getDate()).padStart(2, "0")}`;
    const weekday = local.getDay() || 7;
    const workdays = account.profile.workdays ?? [1, 2, 3, 4, 5];
    const currentTime = `${String(local.getHours()).padStart(2, "0")}:${String(local.getMinutes()).padStart(2, "0")}`;
    const promptKey = `planner-workday-prompt:${account.id}:${date}`;
    if (
      currentTime < start ||
      !workdays.includes(weekday) ||
      workdayDeferredDate === date ||
      localStorage.getItem(promptKey) === "started"
    )
      return;
    const todayTasks = plannerTasks
      .filter((task) => !task.completedAt && !task.excludedFromPlanner)
      .filter((task) => {
        const plannedDate = task.plannedStartAt
          ? dayKey(dateInTimezone(task.plannedStartAt, account.profile.timezone))
          : "";
        return plannedDate === date || task.due === date;
      })
      .sort((a, b) => (a.plannedStartAt || 0) - (b.plannedStartAt || 0));
    const remainingTasks = plannerTasks
      .filter((task) => !task.completedAt && !task.excludedFromPlanner)
      .filter((task) => !todayTasks.some((todayTask) => todayTask.key === task.key));
    setWorkdayCandidateKeys([...todayTasks, ...remainingTasks].map((task) => task.key));
    setWorkdayTaskKeys(todayTasks.map((task) => task.key));
    setWorkdayStartDate(date);
  }, [account?.id, account?.profile.schedule, account?.profile.timezone, account?.profile.workdays, tasks, cards, taskQuery, now, workdayStartDate, workdayDeferredDate, activeWorkday]);
  const nextWorkdayTaskIndex = activeWorkday
    ? activeWorkday.taskKeys.findIndex(
        (taskKey, index) =>
          index > activeWorkday.currentIndex &&
          !tasks.find((task) => task.key === taskKey)?.completedAt,
      )
    : -1;
  const nextWorkdayTask =
    nextWorkdayTaskIndex >= 0
      ? tasks.find((task) => task.key === activeWorkday?.taskKeys[nextWorkdayTaskIndex])
      : undefined;
  const currentWorkdayTask = activeWorkday
    ? tasks.find((task) => task.key === activeWorkday.taskKeys[activeWorkday.currentIndex])
    : undefined;
  const transitionDueAt = nextWorkdayTask
    ? (nextWorkdayTask.plannedStartAt ||
        activeWorkday!.taskStartedAt +
          (currentWorkdayTask?.estimatedMinutes || 45) * 60_000) -
      5 * 60_000
    : Number.POSITIVE_INFINITY;
  const transitionPromptOpen = Boolean(
    activeWorkday &&
      nextWorkdayTask &&
      now >= transitionDueAt &&
      now >= (activeWorkday.snoozedUntil || 0),
  );
  const scheduleTimes = account?.profile.schedule.match(/\d{2}:\d{2}/g) || [];
  const workdayEndTime = scheduleTimes[1];
  const endPromptOpen = Boolean(
    activeWorkday &&
      workdayEndTime &&
      (activeWorkday.date !== accountLocalDate || accountLocalTime >= workdayEndTime) &&
      now >= (activeWorkday.endSnoozedUntil || 0),
  );
  const workdayTrackedMs = activeWorkday
    ? timeEntries
        .filter(
          (entry) =>
            activeWorkday.taskKeys.includes(entry.taskKey) &&
            dayKey(dateInTimezone(entry.startedAt, account?.profile.timezone || "")) === activeWorkday.date,
        )
        .reduce((total, entry) => {
          const end = entry.endedAt || now;
          const duration = entry.source === "manual" || entry.source === "kaiten"
            ? entry.durationMs || Math.max(0, end - entry.startedAt)
            : Math.max(0, end - entry.startedAt);
          return total + duration;
        }, 0)
    : 0;
  const workdayCompletedCount = activeWorkday
    ? activeWorkday.taskKeys.filter((taskKey) => tasks.find((task) => task.key === taskKey)?.completedAt).length
    : 0;
  const visibleCards = cards.filter(
    (card) =>
      !account?.boardIds.length || account.boardIds.includes(card.boardId),
  );
  const isMyRequest = (card: Card) =>
    !!account?.profile.kaitenId &&
    [card.requesterId, card.ownerId].some(
      (userId) =>
        userId != null && String(userId) === account.profile.kaitenId,
    );
  const excludedCardIds = new Set(
    tasks
      .filter((task) => task.excludedFromPlanner)
      .map((task) => task.createdCardId || task.kaitenCardId)
      .filter((cardId): cardId is number => cardId != null),
  );
  const applicantCards = visibleCards.filter(
    (card) => isMyRequest(card) || excludedCardIds.has(card.id),
  );
  const applicantCardIds = new Set(applicantCards.map((card) => card.id));
  const kaitenListCards = visibleCards.filter((card) =>
    kaitenCardView === "requester"
      ? applicantCardIds.has(card.id)
      : !applicantCardIds.has(card.id),
  );
  const filteredKaitenListCards = kaitenListCards.filter((card) => {
    if (kaitenCardView !== "assigned") return true;
    if (
      kaitenBoardFilter !== "all" &&
      String(card.boardId) !== kaitenBoardFilter
    )
      return false;
    if (kaitenStatusFilter === "active" && card.done) return false;
    if (kaitenStatusFilter === "done" && !card.done) return false;
    if (kaitenStatusFilter === "blocked" && !card.blocked) return false;
    if (
      kaitenStatusFilter === "overdue" &&
      (!card.due || Date.parse(card.due) >= Date.now())
    )
      return false;
    const query = kaitenTextFilter.trim().toLocaleLowerCase("ru");
    return !query || card.title.toLocaleLowerCase("ru").includes(query);
  });
  const overdueCards = visibleCards.filter(
    (card) => !card.done && !!card.due && Date.parse(card.due) < Date.now(),
  );
  const cardForTask = (task: PlannerTask) =>
    cards.find((card) => card.id === (task.createdCardId || task.kaitenCardId));
  const dayStart = new Date(now);
  dayStart.setHours(0, 0, 0, 0);
  const dayEnd = new Date(dayStart);
  dayEnd.setDate(dayEnd.getDate() + 1);
  const trackedToday = timeEntries.reduce((total, entry) => {
    if (entry.source === "manual")
      return (
        total +
        (entry.startedAt >= dayStart.getTime() &&
        entry.startedAt < dayEnd.getTime()
          ? entry.durationMs || 0
          : 0)
      );
    return (
      total +
      Math.max(
        0,
        Math.min(entry.endedAt || now, dayEnd.getTime()) -
          Math.max(entry.startedAt, dayStart.getTime()),
      )
    );
  }, 0);
  const reportWeekStart = new Date(now);
  reportWeekStart.setHours(0, 0, 0, 0);
  reportWeekStart.setDate(reportWeekStart.getDate() - ((reportWeekStart.getDay() + 6) % 7));
  const reportWeekEnd = new Date(reportWeekStart);
  reportWeekEnd.setDate(reportWeekEnd.getDate() + 7);
  const reportWeekDays = Array.from({ length: 7 }, (_, index) => {
    const start = new Date(reportWeekStart);
    start.setDate(start.getDate() + index);
    const end = new Date(start);
    end.setDate(end.getDate() + 1);
    const key = dayKey(start);
    const completed = tasks.filter((task) => task.completedAt && dayKey(new Date(task.completedAt)) === key);
    const taskTimes = new Map<string, number>();
    const tracked = timeEntries.reduce((total, entry) => {
      const taskStart = Math.max(entry.startedAt, start.getTime());
      const taskEnd = Math.min(entry.endedAt || now, end.getTime());
      const taskDuration = entry.source === "manual" || entry.source === "kaiten"
        ? (entry.startedAt >= start.getTime() && entry.startedAt < end.getTime()
            ? entry.durationMs || Math.max(0, (entry.endedAt || entry.startedAt) - entry.startedAt) : 0)
        : Math.max(0, taskEnd - taskStart);
      if (taskDuration) taskTimes.set(entry.taskKey, (taskTimes.get(entry.taskKey) || 0) + taskDuration);
      if (entry.source === "manual" || entry.source === "kaiten") {
        return total + taskDuration;
      }
      return total + taskDuration;
    }, 0);
    return { start, completed, tracked, taskTimes };
  });
  const weeklyTaskTime = new Map<string, number>();
  for (const entry of timeEntries) {
    if (!tasks.some((task) => task.key === entry.taskKey)) continue;
    const duration = entry.source === "manual" || entry.source === "kaiten"
      ? (entry.startedAt >= reportWeekStart.getTime() && entry.startedAt < reportWeekEnd.getTime()
          ? entry.durationMs || Math.max(0, (entry.endedAt || entry.startedAt) - entry.startedAt) : 0)
      : Math.max(0, Math.min(entry.endedAt || now, reportWeekEnd.getTime()) - Math.max(entry.startedAt, reportWeekStart.getTime()));
    weeklyTaskTime.set(entry.taskKey, (weeklyTaskTime.get(entry.taskKey) || 0) + duration);
  }
  const reportMajorTasks = tasks.filter((task) => (weeklyTaskTime.get(task.key) || 0) > 60 * 60 * 1000)
    .sort((a, b) => (weeklyTaskTime.get(b.key) || 0) - (weeklyTaskTime.get(a.key) || 0));
  const completedThisWeek = tasks.filter((task) => task.completedAt && task.completedAt >= reportWeekStart.getTime() && task.completedAt < reportWeekEnd.getTime());
  const weekLabel = `${reportWeekStart.toLocaleDateString("ru-RU", { day: "numeric", month: "long" })} — ${new Date(reportWeekEnd.getTime() - 1).toLocaleDateString("ru-RU", { day: "numeric", month: "long", year: "numeric" })}`;
  const completedLines = completedThisWeek.map((task) => `• ${plannerTaskTitle(task)}`);
  const reportPreview = weeklyReportFormat === "short"
    ? `Сводка за неделю (${weekLabel})\n\nВыполнено задач: ${completedThisWeek.length}\nУчтено времени: ${formatTime(reportWeekDays.reduce((sum, day) => sum + day.tracked, 0))}${completedLines.length ? `\n\nСделано:\n${completedLines.join("\n")}` : "\n\nЗавершённых задач за эту неделю нет."}`
    : weeklyReportFormat === "tasks"
      ? `Отчёт по задачам за неделю (${weekLabel})\n\nВыполнено (${completedThisWeek.length}):\n${completedLines.length ? completedLines.join("\n") : "• Нет завершённых задач"}\n\nУчтённое время по задачам:\n${Array.from(weeklyTaskTime.entries()).filter(([, duration]) => duration > 0).sort((a, b) => b[1] - a[1]).map(([key, duration]) => `• ${plannerTaskTitle(tasks.find((task) => task.key === key)!)} — ${formatTime(duration)}`).join("\n") || "• Нет записей времени"}`
      : `Итоги работы за неделю (${weekLabel})\n\nЗа неделю завершено ${completedThisWeek.length} ${completedThisWeek.length === 1 ? "задача" : "задач"}. На работу учтено ${formatTime(reportWeekDays.reduce((sum, day) => sum + day.tracked, 0))}.${completedLines.length ? `\n\nВыполненные задачи:\n${completedLines.join("\n")}` : ""}\n\n${reportMajorTasks.length ? `Основные задачи по затраченному времени:\n${reportMajorTasks.map((task) => `• ${plannerTaskTitle(task)} — ${formatTime(weeklyTaskTime.get(task.key) || 0)}`).join("\n")}` : "По задачам нет записей времени больше одного часа."}`;
  async function copyWeeklyReport() {
    try {
      await navigator.clipboard.writeText(reportPreview);
      setWeeklyReportCopied(true);
      window.setTimeout(() => setWeeklyReportCopied(false), 2000);
    } catch {
      setWeeklyReportCopied(false);
    }
  }

  function saveActiveWorkday(plan: ActiveWorkday) {
    if (!account) return;
    localStorage.setItem(`planner-active-workday:${account.id}`, plan.date);
    localStorage.setItem(
      `planner-workday-plan:${account.id}:${plan.date}`,
      JSON.stringify(plan),
    );
    setActiveWorkday(plan);
  }

  function continueCurrentWorkdayTask() {
    if (!activeWorkday) return;
    saveActiveWorkday({
      ...activeWorkday,
      snoozedUntil: Date.now() + 15 * 60_000,
    });
  }

  function openReschedulePreview() {
    snoozeOverrun();
    if (!account || !activeWorkday) return;
    const remaining = activeWorkday.taskKeys
      .slice(activeWorkday.currentIndex + 1)
      .map((taskKey) => tasks.find((task) => task.key === taskKey))
      .filter((task): task is PlannerTask => !!task && !task.completedAt);
    const scheduleTimes = account.profile.schedule.match(/\d{2}:\d{2}/g) || [];
    const workdayEnd = timestampInTimezone(
      activeWorkday.date,
      scheduleTimes[1] || "18:00",
      account.profile.timezone,
    );
    let cursor = Date.now();
    let hasRoom = cursor < workdayEnd;
    const proposal = remaining.map((task) => {
      const durationMinutes = task.estimatedMinutes || 45;
      const startAt = cursor;
      const endAt = startAt + durationMinutes * 60_000;
      const fits = hasRoom && endAt <= workdayEnd;
      if (fits) cursor = endAt;
      else hasRoom = false;
      return { task, startAt, endAt, durationMinutes, fits };
    });
    setRescheduleRows(proposal);
    setReschedulePreviewOpen(true);
  }

  async function applyReschedule() {
    if (!activeWorkday || !rescheduleRows.length) return;
    setRescheduleBusy(true);
    try {
      const fittingRows = rescheduleRows.filter((row) => row.fits);
      await Promise.all(
        fittingRows.map((row) =>
          db.plannerTasks.update(row.task.key, {
            plannedStartAt: row.startAt,
            updatedAt: Date.now(),
          }),
        ),
      );
      saveActiveWorkday({
        ...activeWorkday,
        snoozedUntil: Date.now() + 15 * 60_000,
      });
      setReschedulePreviewOpen(false);
      setStatus(
        `Расписание обновлено локально. Перепланировано задач: ${fittingRows.length}; вне рабочего дня: ${rescheduleRows.length - fittingRows.length}.`,
      );
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Не удалось обновить расписание.");
    } finally {
      setRescheduleBusy(false);
    }
  }

  function continueWorkdayAfterSummary() {
    if (!activeWorkday) return;
    saveActiveWorkday({
      ...activeWorkday,
      endSnoozedUntil: Date.now() + 30 * 60_000,
    });
  }

  function skipNextWorkdayTask() {
    if (!activeWorkday || nextWorkdayTaskIndex < 0) return;
    saveActiveWorkday({
      ...activeWorkday,
      taskKeys: activeWorkday.taskKeys.filter(
        (_taskKey, index) => index !== nextWorkdayTaskIndex,
      ),
      snoozedUntil: undefined,
    });
  }

  async function switchToNextWorkdayTask() {
    if (!account || !activeWorkday || !nextWorkdayTask) return;
    const switchedAt = Date.now();
    try {
      await startPlannerTimer(account.id, nextWorkdayTask.key, switchedAt, {
        movePreviousCardBack: false,
        updateKaitenCard: false,
        syncToKaiten: false,
      });
      saveActiveWorkday({
        ...activeWorkday,
        currentIndex: nextWorkdayTaskIndex,
        taskStartedAt: switchedAt,
        snoozedUntil: undefined,
      });
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Не удалось переключить задачу.");
    }
  }

  async function finishWorkday() {
    if (!account || !activeWorkday) return;
    const tomorrow = new Date(`${accountLocalDate}T12:00:00`);
    tomorrow.setDate(tomorrow.getDate() + 1);
    const tomorrowKey = dayKey(tomorrow);
    try {
      for (const taskKey of workdayCarryKeys) {
        const task = tasks.find((item) => item.key === taskKey);
        if (!task || task.completedAt) continue;
        const patch: Partial<PlannerTask> = { due: tomorrowKey, updatedAt: Date.now() };
        if (task.plannedStartAt) {
          const planned = new Date(task.plannedStartAt);
          planned.setDate(planned.getDate() + 1);
          patch.plannedStartAt = planned.getTime();
        }
        await db.plannerTasks.update(task.key, patch);
      }
      const current = await db.plannerTimeEntries
        .where("accountId")
        .equals(account.id)
        .filter((entry) => entry.source === "timer" && !entry.endedAt)
        .first();
      if (current)
        await stopPlannerTimer(account.id, current.taskKey, {
          now: Date.now(),
          moveCardBack: false,
          syncToKaiten: false,
        });
      localStorage.removeItem(`planner-workday-plan:${account.id}:${activeWorkday.date}`);
      localStorage.removeItem(`planner-active-workday:${account.id}`);
      setActiveWorkday(null);
      setStatus("Рабочий день завершён. Таймер остановлен, выбранные задачи перенесены.");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Не удалось завершить рабочий день.");
    }
  }

  async function beginWorkday() {
    if (!account || !workdayStartDate || !workdayTaskKeys.length) return;
    const firstTask = tasks.find((task) => task.key === workdayTaskKeys[0]);
    if (!firstTask) return;
    setWorkdayStartBusy(true);
    try {
      const current = await db.plannerTimeEntries
        .where("accountId")
        .equals(account.id)
        .filter((entry) => entry.source === "timer" && !entry.endedAt)
        .first();
      if (
        current &&
        current.taskKey !== firstTask.key &&
        !(await confirmAction(
          "Уже работает таймер другой задачи. Остановить его и запустить первую задачу рабочего дня?",
        ))
      )
        return;
      await startPlannerTimer(account.id, firstTask.key, Date.now(), {
        movePreviousCardBack: false,
        updateKaitenCard: false,
        syncToKaiten: false,
      });
      localStorage.setItem(
        `planner-workday-prompt:${account.id}:${workdayStartDate}`,
        "started",
      );
      saveActiveWorkday({
        date: workdayStartDate,
        taskKeys: [...workdayTaskKeys],
        currentIndex: 0,
        taskStartedAt: Date.now(),
      });
      setWorkdayCarryKeys([...workdayTaskKeys]);
      setWorkdayStartDate("");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Не удалось запустить рабочий день.");
    } finally {
      setWorkdayStartBusy(false);
    }
  }

  function openWorkdayStart() {
    if (!account) return;
    const date = accountLocalDate;
    const todayTasks = plannerTasks
      .filter((task) => !task.completedAt)
      .filter((task) => {
        const plannedDate = task.plannedStartAt
          ? dayKey(dateInTimezone(task.plannedStartAt, account.profile.timezone))
          : "";
        return plannedDate === date || task.due === date;
      })
      .sort((a, b) => (a.plannedStartAt || 0) - (b.plannedStartAt || 0));
    const remainingTasks = plannerTasks
      .filter((task) => !task.completedAt)
      .filter((task) => !todayTasks.some((todayTask) => todayTask.key === task.key));
    setWorkdayCandidateKeys([...todayTasks, ...remainingTasks].map((task) => task.key));
    setWorkdayTaskKeys(todayTasks.map((task) => task.key));
    setWorkdayStartDate(date);
  }

  function deferWorkdayStart() {
    if (!account || !workdayStartDate) return;
    setWorkdayDeferredDate(workdayStartDate);
    setWorkdayStartDate("");
  }

  function snoozeIdlePrompt() {
    if (!account) return;
    localStorage.setItem(
      `planner-no-active-task-snooze:${account.id}`,
      String(Date.now() + 30 * 60_000),
    );
    setIdlePromptOpen(false);
  }

  async function startTaskFromIdlePrompt(task: PlannerTask) {
    if (!account) return;
    setIdlePromptBusy(true);
    try {
      await startPlannerTimer(account.id, task.key, Date.now(), {
        movePreviousCardBack: false,
        updateKaitenCard: false,
        syncToKaiten: false,
      });
      setIdlePromptOpen(false);
      setPage("home");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Не удалось запустить таймер.");
    } finally {
      setIdlePromptBusy(false);
    }
  }

  return (
    <div className="app">
      <aside className="sidebar expanded">
        <div className="brand">
          <div className="logo">
            <Activity size={23} />
          </div>
          <div>
            План и Kaiten<small>Рабочее пространство</small>
          </div>
        </div>
        <nav>
          {pages.map(([key, label, Icon]) => (
            <button
              key={key}
              className={"nav-item " + (page === key ? "selected" : "")}
              onClick={() => setPage(key)}
            >
              <Icon size={17} />
              <span>{label}</span>
              {key === "planner" && activeTasks.length > 0 && (
                <b>{activeTasks.length}</b>
              )}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="sidebar-monitoring-status">
            <span className={account?.kaiten ? "green-dot" : ""} />
            {account?.kaiten ? "Kaiten подключён" : "Kaiten не подключён"}
          </div>
          <button
            className="sidebar-bottom-update"
            disabled={busy || !account?.kaiten}
            onClick={() => void refreshKaiten()}
          >
            <RefreshCw size={14} />
            {busy ? "Обновляю…" : "Обновить Kaiten"}
          </button>
          {desktop && (
            <button
              className="sidebar-bottom-update"
              disabled={desktopUpdate.working || desktopUpdate.ready}
              onClick={() => void desktopUpdate.checkUpdates()}
            >
              <RefreshCw size={14} />
              {desktopUpdate.working ? "Проверяем…" : "Проверить обновления"}
            </button>
          )}
          {desktop && desktopUpdate.ready && (
            <button
              className="sidebar-bottom-update primary"
              onClick={() => void desktopUpdate.install(true)}
            >
              Установить обновление
            </button>
          )}
        </div>
      </aside>
      <main>
        <header>
          <div className="header-left">
            <span>Рабочее пространство</span>
            <span className="muted">/</span>
            <strong>{pages.find(([key]) => key === page)?.[1]}</strong>
          </div>
          <div className="header-actions">
            {(accounts?.length || 0) > 1 && (
              <select
                className="account-picker"
                aria-label="Профиль"
                value={id}
                onChange={(event) => setActiveId(event.target.value)}
              >
                {accounts?.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name || item.profile.name || "Профиль"}
                  </option>
                ))}
              </select>
            )}
            <button
              className="icon"
              title="Тема"
              onClick={() => {
                const next =
                  document.documentElement.dataset.theme === "dark"
                    ? "light"
                    : "dark";
                document.documentElement.dataset.theme = next;
                localStorage.setItem("theme", next);
              }}
            >
              ◐
            </button>
          </div>
        </header>
        <div className="content">
          {status && (
            <p className="status" role="status">
              {status}
            </p>
          )}
          {page === "home" && (
            <>
            <div className="home-quick-actions">
              <button
                className="primary"
                disabled={busy || !account?.kaiten || boards.length === 0}
                onClick={openHomeCreate}
              >
                <Plus size={16} /> Создать задачу
              </button>
            </div>
            <section className="panel workday-home-panel">
              <div className="workday-home-copy">
                <span className="home-create-kicker">Планировщик · {accountLocalNow.toLocaleDateString("ru-RU", { weekday: "long", day: "numeric", month: "long" })}</span>
                {activeWorkday ? (
                  <>
                    <h2>Рабочий день идёт</h2>
                    <p>{currentWorkdayTask ? `Сейчас: ${plannerTaskTitle(currentWorkdayTask)}` : "План на сегодня завершён"}</p>
                  </>
                ) : (
                  <>
                    <h2>План на сегодня</h2>
                    <p>{activeTasks.length ? `${activeTasks.length} активных задач в планировщике. Выберите, чем заняться сегодня.` : "Добавьте задачи в планировщик, чтобы составить план дня."}</p>
                  </>
                )}
              </div>
              {activeWorkday ? (
                <div className="workday-home-status">
                  <strong>{formatTime(workdayTrackedMs)}</strong>
                  <small>учтено сегодня</small>
                </div>
              ) : (
                <button className="primary" disabled={!activeTasks.length} onClick={openWorkdayStart}>Составить план дня</button>
              )}
            </section>
            <div className="dashboard-grid">
              <section className="panel">
                <div className="panel-head">
                  <div>
                    <h2>Рабочая сводка</h2>
                    <p>Задачи Kaiten и планировщика</p>
                  </div>
                  <div className="home-panel-actions">
                    <button
                      className="text-button"
                      disabled={busy}
                      onClick={() => void refreshKaiten()}
                    >
                      <RefreshCw size={14} /> Обновить Kaiten
                    </button>
                  </div>
                </div>
                <div className="metrics">
                  <div className="metric">
                    <strong>
                      {visibleCards.filter((card) => !card.done).length}
                    </strong>
                    <span>Активных карточек</span>
                  </div>
                  <div className="metric">
                    <strong>{overdueCards.length}</strong>
                    <span>Просрочено в Kaiten</span>
                  </div>
                  <div className="metric">
                    <strong>{activeTasks.length}</strong>
                    <span>В планировщике</span>
                  </div>
                  <div className="metric">
                    <strong>{formatTime(trackedToday)}</strong>
                    <span>Учтено сегодня</span>
                  </div>
                </div>
              </section>
              <section className="panel home-running-panel" aria-live="polite">
                <div className="panel-head">
                  <div>
                    <h2>Сейчас идёт время</h2>
                    <p>Задачи с запущенным таймером</p>
                  </div>
                  <Clock3 size={18} aria-hidden="true" />
                </div>
                {activeTimers.filter((entry) => entry.accountId === id).length ? (
                  <div className="home-running-list">
                    {activeTimers
                      .filter((entry) => entry.accountId === id)
                      .map((entry) => {
                        const task = tasks.find((item) => item.key === entry.taskKey);
                        if (!task) return null;
                        const elapsed = Math.max(0, now - entry.startedAt);
                        return (
                          <div className="home-running-task" key={entry.key}>
                            <span className="home-running-indicator" />
                            <div className="home-running-copy">
                              <strong>{plannerTaskTitle(task)}</strong>
                              <small>Запущено в {new Date(entry.startedAt).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}</small>
                            </div>
                            <strong className="home-running-elapsed">{formatTime(elapsed)}</strong>
                          </div>
                        );
                      })}
                  </div>
                ) : (
                  <div className="home-running-empty">
                    <Clock3 size={22} />
                    <span>Сейчас нет задач с запущенным таймером</span>
                    <small>Запустите учёт времени в любой задаче планировщика</small>
                  </div>
                )}
              </section>
              <section className="panel">
                <div className="panel-head">
                  <div>
                    <h2>Ближайшие задачи</h2>
                    <p>Из планировщика</p>
                  </div>
                  <button
                    className="text-button"
                    onClick={() => setPage("planner")}
                  >
                    Открыть план →
                  </button>
                </div>
                {activeTasks.slice(0, 6).map((task) => (
                  <div className="task" key={task.key}>
                    <span className="task-dot" />
                    <div>
                      <strong>{plannerTaskTitle(task)}</strong>
                      <small>
                        {task.due ? `Срок ${task.due}` : "Без срока"}
                      </small>
                    </div>
                    <PlannerTimeTracker accountId={id} taskKey={task.key} />
                  </div>
                ))}
                {activeTasks.length === 0 && (
                  <div className="empty">
                    Добавьте первую задачу в планировщик.
                  </div>
                )}
              </section>
            </div>
            </>
          )}
          {page === "home" && homeCreateOpen && (
            <div
              className="home-create-backdrop"
              onMouseDown={(event) => {
                if (event.target === event.currentTarget && !busy) closeHomeCreate();
              }}
            >
              <section
                className="home-create-dialog"
                role="dialog"
                aria-modal="true"
                aria-labelledby="home-create-heading"
              >
                {homeCreateStep === "form" ? (
                  <form
                    className="form"
                    onSubmit={(event) => {
                      event.preventDefault();
                      setHomeCreateError("");
                      setHomeCreateStep("confirm");
                    }}
                  >
                    <div className="home-create-heading">
                      <div>
                        <span className="home-create-kicker">Новая карточка</span>
                        <h2 id="home-create-heading">Создать задачу</h2>
                      </div>
                      <button
                        className="icon"
                        type="button"
                        aria-label="Закрыть"
                        disabled={busy}
                        onClick={closeHomeCreate}
                      >
                        ×
                      </button>
                    </div>
                    <label>
                      Название
                      <input
                        autoFocus
                        required
                        maxLength={1024}
                        value={homeCreateTitle}
                        onChange={(event) => setHomeCreateTitle(event.target.value)}
                        placeholder="Например, подготовить план работ"
                      />
                    </label>
                    <label>
                      Описание
                      <textarea
                        rows={4}
                        maxLength={32768}
                        value={homeCreateDescription}
                        onChange={(event) => setHomeCreateDescription(event.target.value)}
                        placeholder="Что нужно сделать и какой результат ожидается"
                      />
                    </label>
                    <div className="home-create-fields">
                      <label>
                        Доска
                        <select
                          required
                          value={homeCreateBoardId || ""}
                          onChange={(event) => {
                            setHomeCreateBoardId(Number(event.target.value));
                            setHomeCreateColumnId(0);
                          }}
                        >
                          <option value="">Выберите доску</option>
                          {boards.map((board) => (
                            <option key={board.id} value={board.id}>{board.name}</option>
                          ))}
                        </select>
                      </label>
                      <label>
                        Колонка
                        <select
                          required
                          value={homeCreateColumnId || ""}
                          onChange={(event) => setHomeCreateColumnId(Number(event.target.value))}
                          disabled={!homeCreateBoardId}
                        >
                          <option value="">Выберите колонку</option>
                          {boards.find((board) => board.id === homeCreateBoardId)?.columns.map((column) => (
                            <option key={column.id} value={column.id}>{column.name}</option>
                          ))}
                        </select>
                      </label>
                      <label>
                        Срок
                        <input
                          type="date"
                          value={homeCreateDue}
                          onChange={(event) => setHomeCreateDue(event.target.value)}
                        />
                      </label>
                    </div>
                    <p className="home-create-note">Ответственный не выбран — используется поведение Kaiten по умолчанию.</p>
                    <div className="home-create-actions">
                      <button type="button" disabled={busy} onClick={closeHomeCreate}>Отмена</button>
                      <button className="primary" type="submit" disabled={busy || !homeCreateTitle.trim() || !homeCreateBoardId || !homeCreateColumnId}>
                        Продолжить <ChevronRight size={16} />
                      </button>
                    </div>
                  </form>
                ) : (
                  <div className="form">
                    <div className="home-create-heading">
                      <div>
                        <span className="home-create-kicker">Проверьте перед отправкой</span>
                        <h2 id="home-create-heading">Создать в Kaiten?</h2>
                      </div>
                      <button
                        className="icon"
                        type="button"
                        aria-label="Закрыть"
                        disabled={busy}
                        onClick={closeHomeCreate}
                      >
                        ×
                      </button>
                    </div>
                    <dl className="home-create-summary">
                      <div><dt>Название</dt><dd>{homeCreateTitle.trim()}</dd></div>
                      <div><dt>Доска</dt><dd>{boards.find((board) => board.id === homeCreateBoardId)?.name}</dd></div>
                      <div><dt>Колонка</dt><dd>{boards.find((board) => board.id === homeCreateBoardId)?.columns.find((column) => column.id === homeCreateColumnId)?.name}</dd></div>
                      <div><dt>Срок</dt><dd>{homeCreateDue ? new Date(`${homeCreateDue}T00:00:00`).toLocaleDateString("ru-RU") : "Не задан"}</dd></div>
                      {homeCreateDescription.trim() && <div><dt>Описание</dt><dd className="home-create-description-preview">{homeCreateDescription.trim()}</dd></div>}
                    </dl>
                    {homeCreateError && (
                      <p className="home-create-error" role="alert">
                        Не удалось создать карточку: {homeCreateError}<br />
                        Задача сохранена в планировщике со статусом ошибки.
                      </p>
                    )}
                    <div className="home-create-actions">
                      <button type="button" disabled={busy} onClick={() => setHomeCreateStep("form")}>Назад к форме</button>
                      <button className="primary" type="button" disabled={busy} onClick={() => void createHomeKaitenTask()}>
                        <Plus size={16} /> {busy ? "Создаю…" : "Создать в Kaiten"}
                      </button>
                    </div>
                  </div>
                )}
              </section>
            </div>
          )}
          {page === "kaiten" && (
            <section className="panel">
              <div className="panel-head">
                <div>
                  <h2>Мои карточки Kaiten</h2>
                  <p>
                    {account?.kaiten
                      ? `${kaitenCardView === "requester" ? applicantCards.length : visibleCards.length - applicantCards.length} карточек · ${boards.length} досок`
                      : "Сначала подключите Kaiten в настройках"}
                  </p>
                </div>
                <button
                  className="text-button"
                  disabled={busy || !account?.kaiten}
                  onClick={() => void refreshKaiten()}
                >
                  <RefreshCw size={14} /> {busy ? "Обновляю…" : "Обновить"}
                </button>
              </div>
              <div className="kaiten-card-tabs" role="tablist" aria-label="Карточки Kaiten">
                <button
                  type="button"
                  role="tab"
                  aria-selected={kaitenCardView === "assigned"}
                  className={kaitenCardView === "assigned" ? "active" : ""}
                  onClick={() => setKaitenCardView("assigned")}
                >
                  Общий список
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={kaitenCardView === "requester"}
                  className={kaitenCardView === "requester" ? "active" : ""}
                  onClick={() => setKaitenCardView("requester")}
                >
                  Я заявитель ({applicantCards.length})
                </button>
              </div>
              {kaitenCardView === "assigned" && (
                <div className="kaiten-list-filters">
                  <label>
                    Доска
                    <select
                      value={kaitenBoardFilter}
                      onChange={(event) => {
                        setKaitenBoardFilter(event.target.value);
                        setKaitenFilterSaved(false);
                      }}
                    >
                      <option value="all">Все доски</option>
                      {boards.map((board) => (
                        <option key={board.id} value={String(board.id)}>
                          {board.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Статус
                    <select
                      value={kaitenStatusFilter}
                      onChange={(event) => {
                        setKaitenStatusFilter(event.target.value);
                        setKaitenFilterSaved(false);
                      }}
                    >
                      <option value="active">Активные</option>
                      <option value="done">Завершённые</option>
                      <option value="blocked">Заблокированные</option>
                      <option value="overdue">Просроченные</option>
                      <option value="all">Любой статус</option>
                    </select>
                  </label>
                  <label className="kaiten-filter-search">
                    Поиск
                    <input
                      value={kaitenTextFilter}
                      onChange={(event) => {
                        setKaitenTextFilter(event.target.value);
                        setKaitenFilterSaved(false);
                      }}
                      placeholder="Название карточки"
                    />
                  </label>
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => {
                      if (id)
                        localStorage.setItem(
                          `kaiten-list-filter:${id}`,
                          JSON.stringify({
                            boardId: kaitenBoardFilter,
                            text: kaitenTextFilter,
                            status: kaitenStatusFilter,
                          }),
                        );
                      setKaitenFilterSaved(true);
                    }}
                  >
                    {kaitenFilterSaved ? "Фильтр сохранён" : "Сохранить фильтр"}
                  </button>
                </div>
              )}
              {filteredKaitenListCards
                .filter((card) =>
                  kaitenCardView === "requester"
                    ? !card.done
                    : kaitenStatusFilter !== "active" || !card.done,
                )
                .map((card) => (
                  <div className="task kaiten-task" key={card.key}>
                    <span
                      className={
                        "task-dot " +
                        (overdueCards.some((item) => item.id === card.id)
                          ? "red"
                          : "")
                      }
                    />
                    <div>
                      <strong>{card.title}</strong>
                      <small>
                        {boards.find((board) => board.id === card.boardId)
                          ?.name || "Kaiten"}
                        {" · "}
                        {boards
                          .find((board) => board.id === card.boardId)
                          ?.columns.find((column) => column.id === card.columnId)
                          ?.name || ""}
                        {card.due
                          ? ` · срок ${card.due.slice(0, 10)}`
                          : " · без срока"}
                        {card.blocked ? " · заблокирована" : ""}
                      </small>
                      <a
                        className="task-link"
                        href={kaiten.cardUrl(
                          account!,
                          card,
                          boards.find((board) => board.id === card.boardId),
                        )}
                        target="_blank"
                        rel="noreferrer"
                        onClick={
                          desktop
                            ? (event) => {
                                event.preventDefault();
                                const url = kaiten.cardUrl(
                                  account!,
                                  card,
                                  boards.find(
                                    (board) => board.id === card.boardId,
                                  ),
                                );
                                if (url) void openExternal(url);
                              }
                            : undefined
                        }
                      >
                        Открыть в Kaiten <ExternalLink size={12} />
                      </a>
                    </div>
                    <button
                      onClick={() => void addCardToPlanner(card)}
                      disabled={tasks.some(
                        (task) =>
                          task.kaitenCardId === card.id ||
                          task.createdCardId === card.id,
                      )}
                    >
                      {tasks.some(
                        (task) =>
                          task.kaitenCardId === card.id ||
                          task.createdCardId === card.id,
                      )
                        ? "Перемещено в планировщик"
                        : "В планировщик"}
                    </button>
                  </div>
                ))}
              {filteredKaitenListCards.filter((card) =>
                kaitenCardView === "requester"
                  ? !card.done
                  : kaitenStatusFilter !== "active" || !card.done,
              ).length === 0 && (
                <div className="empty">
                  {kaitenCardView === "requester"
                    ? "Нет активных заявок, где вы указаны заявителем."
                    : "Нет активных карточек. Проверьте подключение и обновите данные."}
                </div>
              )}
            </section>
          )}
          {page === "planner" && account && (
            <>
            <PlannerBotsPanel account={account} />
            <div className="planner-layout">
              <div
                className={editingKey ? "planner-modal-backdrop" : ""}
                onMouseDown={(event) => {
                  if (editingKey && event.target === event.currentTarget) resetForm();
                }}
              >
              <form
                className={`panel form planner-form ${editingKey ? "planner-edit-modal" : ""}`}
                onSubmit={(event) => void saveTask(event, false)}
              >
                <h2>{editingKey ? "Изменить задачу" : "Новая задача"}</h2>
                <label>
                  Название
                  <input
                    required
                    maxLength={1024}
                    value={title}
                    onChange={(event) => setTitle(event.target.value)}
                    placeholder="Например, подготовить план работ"
                  />
                </label>
                <label>
                  Описание
                  <textarea
                    rows={3}
                    maxLength={32768}
                    value={description}
                    onChange={(event) => setDescription(event.target.value)}
                  />
                </label>
                <div className="planner-fields">
                  <label>
                    Начать в
                    <input
                      type="datetime-local"
                      value={plannedStart}
                      onChange={(event) => setPlannedStart(event.target.value)}
                    />
                  </label>
                  <label>
                    Оценка, мин
                    <input
                      type="number"
                      min="1"
                      max="1440"
                      value={estimatedMinutes}
                      onChange={(event) => setEstimatedMinutes(event.target.value)}
                      placeholder="Например, 45"
                    />
                  </label>
                  <label>
                    Срок
                    <input
                      type="date"
                      value={due}
                      onChange={(event) => setDue(event.target.value)}
                    />
                  </label>
                  <label>
                    Доска Kaiten
                    <input
                      type="search"
                      value={boardSearch}
                      onChange={(event) => setBoardSearch(event.target.value)}
                      placeholder="Поиск доски"
                      aria-label="Поиск доски Kaiten"
                    />
                    <select
                      value={boardId || ""}
                      onChange={(event) => {
                        const next = Number(event.target.value);
                        setBoardId(next);
                        setColumnId(
                          boards.find((board) => board.id === next)?.columns[0]
                            ?.id || 0,
                        );
                      }}
                    >
                      <option value="">Локальная задача</option>
                      {boards.filter((board) => board.name.toLocaleLowerCase().includes(boardSearch.trim().toLocaleLowerCase())).map((board) => (
                        <option key={board.id} value={board.id}>
                          {board.name}
                        </option>
                      ))}
                    </select>
                    {boardId > 0 && (
                      <button
                        type="button"
                        className="secondary"
                        disabled={boardId === defaultBoardId}
                        onClick={() => {
                          localStorage.setItem(`plannerDefaultKaitenBoard:${id}`, String(boardId));
                          setDefaultBoardId(boardId);
                        }}
                      >
                        {boardId === defaultBoardId ? "Доска по умолчанию" : "Сделать доской по умолчанию"}
                      </button>
                    )}
                  </label>
                  <label>
                    Колонка
                    <select
                      value={columnId || ""}
                      onChange={(event) =>
                        setColumnId(Number(event.target.value))
                      }
                    >
                      <option value="">Выберите колонку</option>
                      {boards
                        .find((board) => board.id === boardId)
                        ?.columns.map((column) => (
                          <option key={column.id} value={column.id}>
                            {column.name}
                          </option>
                        ))}
                    </select>
                  </label>
                </div>
                {editingKey && editingCardId && (
                  <section className="kaiten-comments" aria-label="История комментариев Kaiten">
                    <h3>История переписки</h3>
                    {cardCommentsLoading ? (
                      <p className="muted">Загружаю комментарии из Kaiten…</p>
                    ) : cardCommentsError ? (
                      <p className="kaiten-comments-error" role="status">{cardCommentsError}</p>
                    ) : cardComments.length === 0 ? (
                      <p className="muted">Комментариев пока нет.</p>
                    ) : (
                      <div className="kaiten-comments-list">
                        {cardComments.map((comment) => {
                          const timestamp = comment.created ? Date.parse(comment.created) : NaN;
                          return (
                            <article className="kaiten-comment" key={comment.id}>
                              <header>
                                <strong>{comment.author_name || "Участник Kaiten"}</strong>
                                {Number.isFinite(timestamp) && (
                                  <time dateTime={comment.created || undefined}>
                                    {new Date(timestamp).toLocaleString("ru-RU", {
                                      day: "2-digit", month: "2-digit", year: "numeric",
                                      hour: "2-digit", minute: "2-digit",
                                    })}
                                  </time>
                                )}
                              </header>
                              <p>{comment.text}</p>
                            </article>
                          );
                        })}
                      </div>
                    )}
                  </section>
                )}
                <div className="planner-form-actions">
                  <button
                    className="primary"
                    type="submit"
                    disabled={busy || !title.trim()}
                  >
                    <Plus size={16} />{" "}
                    {editingKey ? "Сохранить" : "Сохранить локально"}
                  </button>
                  {!editingKey && (
                    <button
                      type="button"
                      disabled={
                        busy ||
                        !title.trim() ||
                        !account?.kaiten ||
                        !boardId ||
                        !columnId
                      }
                      onClick={(event) =>
                        void saveTask(
                          {
                            preventDefault: () => event.preventDefault(),
                          } as React.FormEvent,
                          true,
                        )
                      }
                    >
                      <Plus size={16} /> Создать в Kaiten
                    </button>
                  )}
                  {editingKey && (
                    <button type="button" onClick={resetForm}>
                      Отмена
                    </button>
                  )}
                </div>
              </form>
              </div>
              <section className="panel">
                <div className="panel-head">
                  <div>
                    <h2>Задачи</h2>
                    <p>Выберите дату или просмотрите весь список</p>
                  </div>
                  <input
                    aria-label="Дата планировщика"
                    type="date"
                    value={selectedDay}
                    onChange={(event) => setSelectedDay(event.target.value)}
                  />
                </div>
                <div className="planner-view-tabs">
                  <button
                    className={plannerView === "active" ? "selected" : ""}
                    onClick={() => setPlannerView("active")}
                  >
                    Актуальные ({plannerTasks.filter((task) => !task.completedAt).length})
                  </button>
                  <button
                    className={plannerView === "completed" ? "selected" : ""}
                    onClick={() => setPlannerView("completed")}
                  >
                    Выполненные ({plannerTasks.filter((task) => !!task.completedAt).length})
                  </button>
                  <button
                    className={
                      selectedDay === dayKey(new Date()) ? "selected" : ""
                    }
                    onClick={() => setSelectedDay(dayKey(new Date()))}
                  >
                    Сегодня
                  </button>
                  <button
                    className={!selectedDay ? "selected" : ""}
                    onClick={() => setSelectedDay("")}
                  >
                    Все даты
                  </button>
                </div>
                {plannerTasks
                  .filter((task) =>
                    plannerView === "completed"
                      ? !!task.completedAt
                      : !task.completedAt,
                  )
                  .filter((task) => !selectedDay || task.due === selectedDay)
                  .map((task) => {
                    const card = cardForTask(task);
                    const kaitenCardId =
                      task.createdCardId || task.kaitenCardId || card?.id;
                    return (
                      <div className="task planner-task" key={task.key}>
                        <button
                          className={
                            "planner-complete " +
                            (task.completedAt ? "done" : "")
                          }
                          aria-label={
                            task.completedAt
                              ? "Вернуть в работу"
                              : "Завершить задачу"
                          }
                          onClick={() => void toggleComplete(task)}
                        >
                          <Check size={16} />
                        </button>
                        <div
                          className={
                            task.completedAt ? "planner-task-done" : ""
                          }
                        >
                          <strong>{plannerTaskTitle(task)}</strong>
                          <small>
                            {task.due ? `Срок ${task.due}` : "Без срока"} ·{" "}
                            {task.plannedStartAt
                              ? `Старт ${new Date(task.plannedStartAt).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })} · `
                              : ""}
                            {task.estimatedMinutes ? `оценка ${task.estimatedMinutes} мин · ` : ""}
                            {task.state === "error"
                              ? `Ошибка Kaiten: ${task.error}`
                              : card
                                ? `Kaiten · ${card.state === 2 ? "В работе" : card.state === 3 ? "Готово" : "В очереди"}`
                                : task.state === "created"
                                  ? `Задача Kaiten #${kaitenCardId ?? ""} создана`
                                  : "Локальная задача"}
                          </small>
                          {kaitenCardId && (
                            <small className="planner-kaiten-id">
                              Номер задачи в Kaiten: #{kaitenCardId}
                            </small>
                          )}
                          {card && account && (
                            <a
                              className="task-link"
                              href={kaiten.cardUrl(
                                account,
                                card,
                                boards.find(
                                  (board) => board.id === card.boardId,
                                ),
                              )}
                              target="_blank"
                              rel="noreferrer"
                            >
                              Открыть в Kaiten <ExternalLink size={12} />
                            </a>
                          )}
                          {!task.completedAt && card?.state === 1 && account?.kaiten && runningTimer?.taskKey !== task.key && (
                            <button
                              type="button"
                              className="primary planner-take-work"
                              disabled={busy}
                              onClick={() => void takePlannerTaskInWork(task)}
                            >
                              Взять в работу
                            </button>
                          )}
                          <PlannerTimeTracker
                            accountId={id}
                            taskKey={task.key}
                          />
                        </div>
                        {kaitenCardId && account?.kaiten && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => {
                              setReportTask(task);
                              setReportAiStatus("");
                              setReportRequest("");
                              setReportWork("");
                              setReportIssues("");
                              setReportResult("");
                            }}
                          >
                            <FileText size={14} /> Отчёт
                          </button>
                        )}
                        {!kaitenCardId && account?.kaiten && (
                          <button
                            type="button"
                            disabled={
                              busy ||
                              task.state === "creating" ||
                              !task.boardId ||
                              !task.columnId
                            }
                            title={
                              !task.boardId || !task.columnId
                                ? "Выберите доску и колонку в настройках задачи"
                                : undefined
                            }
                            onClick={() => void createCardInKaiten(task)}
                          >
                            <Plus size={14} /> Создать в Kaiten
                          </button>
                        )}
                        <button disabled={busy} onClick={() => editTask(task)}>
                          Изменить
                        </button>
                        {!task.completedAt && kaitenCardId && card && (
                          <button
                            type="button"
                            disabled={busy}
                            title="Переместить задачу во вкладку «Я заявитель»"
                            onClick={() => void excludeFromPlanner(task)}
                          >
                            В «Я заявитель»
                          </button>
                        )}
                        <button
                          disabled={busy}
                          aria-label="Удалить задачу"
                          onClick={() => void deleteTask(task)}
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                    );
                  })}
                {plannerTasks.filter((task) =>
                  plannerView === "completed"
                    ? !!task.completedAt
                    : !task.completedAt,
                ).filter((task) => !selectedDay || task.due === selectedDay).length === 0 && (
                  <div className="empty">На выбранную дату задач нет.</div>
                )}
              </section>
            </div>
            {reportTask && (
              <div className="planner-modal-backdrop" onMouseDown={(event) => {
                if (event.target === event.currentTarget && !busy) setReportTask(null);
              }}>
                <form className="panel form planner-form planner-report-modal" onSubmit={(event) => void sendTaskReport(event)}>
                  <h2>Отчёт по задаче</h2>
                  <p className="planner-report-task-title">{reportTask.title}</p>
                  <label>
                    Причина обращения / что требовалось решить
                    <textarea required rows={2} maxLength={5000} value={reportRequest} onChange={(event) => setReportRequest(event.target.value)} placeholder="Опишите запрос и ожидаемый результат" />
                  </label>
                  <label>
                    Что сделано
                    <textarea required rows={3} maxLength={10000} value={reportWork} onChange={(event) => setReportWork(event.target.value)} placeholder="Перечислите выполненные действия" />
                  </label>
                  <label>
                    Какие проблемы были
                    <textarea required rows={2} maxLength={5000} value={reportIssues} onChange={(event) => setReportIssues(event.target.value)} placeholder="Если проблем не было, укажите: Не выявлено" />
                  </label>
                  <label>
                    Что удалось сделать / итоговый результат
                    <textarea required rows={2} maxLength={5000} value={reportResult} onChange={(event) => setReportResult(event.target.value)} placeholder="Опишите результат и текущее состояние" />
                  </label>
                  <div className="planner-report-preview">
                    <strong>Предпросмотр комментария</strong>
                    <pre>{reportText}</pre>
                  </div>
                  {reportAiStatus && <p className="planner-report-ai-status" role="status">{reportAiStatus}</p>}
                  <div className="planner-form-actions">
                    <button type="button" disabled={busy || !reportRequest.trim() || !reportWork.trim() || !reportIssues.trim() || !reportResult.trim() || account?.ai.provider === "local"} onClick={() => void polishTaskReport()} title={account?.ai.provider === "local" ? "Для редактирования выберите настроенный AI-провайдер" : undefined}>
                      <Sparkles size={15} /> {busy ? "Обрабатываю…" : "Улучшить с ИИ"}
                    </button>
                    <button className="primary" type="submit" disabled={busy || !reportRequest.trim() || !reportWork.trim() || !reportIssues.trim() || !reportResult.trim()}>
                      <FileText size={15} /> {busy ? "Отправляю…" : "Отправить отчёт в Kaiten"}
                    </button>
                    <button type="button" disabled={busy} onClick={() => setReportTask(null)}>Отмена</button>
                  </div>
                </form>
              </div>
            )}
            </>
          )}
          {page === "reports" && (
            <section className="panel">
              <section className="planner-day-summary" aria-label="Сводка за неделю">
                <div className="planner-day-summary-head">
                  <div>
                    <h2>Сводка за неделю</h2>
                    <p>{weekLabel}</p>
                  </div>
                </div>
                <section className="weekly-report-copy" aria-label="Текстовая сводка">
                  <div className="weekly-report-format-head">
                    <div>
                      <h3>Сводка задач для копирования</h3>
                      <p>Выберите вариант, проверьте текст и скопируйте его в чат или документ.</p>
                    </div>
                    <button type="button" className="primary" onClick={() => void copyWeeklyReport()}>
                      <Copy size={15} /> {weeklyReportCopied ? "Скопировано" : "Копировать сводку"}
                    </button>
                  </div>
                  <div className="weekly-report-formats" role="group" aria-label="Вариант сводки">
                    <button type="button" aria-pressed={weeklyReportFormat === "short"} className={weeklyReportFormat === "short" ? "selected" : ""} onClick={() => setWeeklyReportFormat("short")}>
                      <strong>Коротко</strong><span>Итог и выполненное</span>
                    </button>
                    <button type="button" aria-pressed={weeklyReportFormat === "tasks"} className={weeklyReportFormat === "tasks" ? "selected" : ""} onClick={() => setWeeklyReportFormat("tasks")}>
                      <strong>По задачам</strong><span>Список и время</span>
                    </button>
                    <button type="button" aria-pressed={weeklyReportFormat === "manager"} className={weeklyReportFormat === "manager" ? "selected" : ""} onClick={() => setWeeklyReportFormat("manager")}>
                      <strong>Для руководителя</strong><span>Готовый текст итогов</span>
                    </button>
                  </div>
                  <pre className="weekly-report-preview">{reportPreview}</pre>
                </section>
                <div className="weekly-report-days">
                  {reportWeekDays.map(({ start, completed, tracked, taskTimes }) => (
                    <details className="weekly-report-day" key={dayKey(start)}>
                      <summary className="weekly-report-day-head">
                        <h3>{start.toLocaleDateString("ru-RU", { weekday: "long", day: "numeric", month: "long" })}</h3>
                        <strong>{formatTime(tracked)}</strong>
                      </summary>
                      {taskTimes.size || completed.length ? (
                        <ul className="planner-day-summary-list">
                          {tasks.filter((task) => taskTimes.has(task.key) || completed.some((item) => item.key === task.key)).map((task) => <li key={task.key}><span>{plannerTaskTitle(task)}{completed.some((item) => item.key === task.key) && <small>Завершена</small>}</span>{taskTimes.has(task.key) && <strong>{formatTime(taskTimes.get(task.key) || 0)}</strong>}</li>)}
                        </ul>
                      ) : <p className="planner-day-summary-note">Нет задач или учтённого времени.</p>}
                    </details>
                  ))}
                </div>
                <div className="weekly-report-major">
                  <h3>Крупнейшие задачи за неделю</h3>
                  <p className="planner-day-summary-note">Задачи, на которые потрачено больше часа.</p>
                  {reportMajorTasks.length ? (
                    <ul className="planner-day-summary-list">
                      {reportMajorTasks.map((task) => <li key={task.key}><span>{plannerTaskTitle(task)}</span><strong>{formatTime(weeklyTaskTime.get(task.key) || 0)}</strong></li>)}
                    </ul>
                  ) : <p className="planner-day-summary-note">Задач с таким временем пока нет.</p>}
                </div>
              </section>
            </section>
          )}
          {page === "settings" && (
            <div className="settings-grid">
              {desktop && (
                <section className="panel form">
                  <h2>Запуск приложения</h2>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={launchAtStartup}
                      disabled={!autostartReady}
                      onChange={(event) => {
                        const enabled = event.target.checked;
                        setAutostartReady(false);
                        void (async () => {
                          try {
                            if (enabled) await enableAutostart();
                            else await disableAutostart();
                            setLaunchAtStartup(enabled);
                            setStatus("");
                          } catch (error) {
                            setStatus(
                              error instanceof Error
                                ? error.message
                                : "Не удалось изменить настройку автозапуска",
                            );
                          } finally {
                            setAutostartReady(true);
                          }
                        })();
                      }}
                    />
                    Запускать приложение при старте системы
                  </label>
                  <p className="muted">
                    Приложение запустится в фоне и останется доступно в области уведомлений.
                  </p>
                </section>
              )}
              <section className="panel form">
                <h2>Подключение Kaiten</h2>
                {account?.kaiten && (
                  <p className="connected-service">
                    <span className="green-dot" /> Подключён: {account.kaiten}
                  </p>
                )}
                <form onSubmit={(event) => void connectKaiten(event)}>
                  <label>
                    Адрес Kaiten
                    <input
                      type="url"
                      required
                      value={apiUrl || account?.kaiten || ""}
                      onChange={(event) => setApiUrl(event.target.value)}
                      placeholder="https://ваш-домен.kaiten.ru"
                    />
                  </label>
                  <label>
                    API-токен
                    <input
                      type="password"
                      required
                      autoComplete="new-password"
                      value={token}
                      onChange={(event) => setToken(event.target.value)}
                    />
                  </label>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={rememberToken}
                      onChange={(event) => {
                        const value = event.target.checked;
                        setRememberToken(value);
                        void setRememberAuthorization(id, value).catch(
                          (error) =>
                            setStatus(
                              error instanceof Error
                                ? error.message
                                : "Не удалось изменить хранение токена",
                            ),
                        );
                      }}
                    />
                    Запомнить токен на этом устройстве
                  </label>
                  <button
                    className="primary"
                    disabled={
                      busy ||
                      (!apiUrl.trim() && !account?.kaiten) ||
                      !token.trim()
                    }
                  >
                    {busy
                      ? "Подключаю…"
                      : account?.kaiten
                        ? "Сохранить подключение"
                        : "Подключить Kaiten"}
                  </button>
                </form>
                {account?.kaiten && (
                  <>
                    <details className="kaiten-board-settings">
                      <summary>Доски</summary>
                      {boards.map((board) => (
                        <label className="check" key={board.id}>
                          <input
                            type="checkbox"
                            checked={account.boardIds.includes(board.id)}
                            onChange={(event) => {
                              const selected = event.target.checked
                                ? [...new Set([...account.boardIds, board.id])]
                                : account.boardIds.filter(
                                    (value) => value !== board.id,
                                  );
                              void db.accounts.update(id, { boardIds: selected });
                            }}
                          />
                          {board.name}
                        </label>
                      ))}
                    </details>
                    <button
                      onClick={() =>
                        void (async () => {
                          if (
                            !(await confirmAction(
                              "Отключить Kaiten и удалить его токен с этого устройства? Локальные задачи планировщика останутся.",
                            ))
                          )
                            return;
                          await clearServiceSecret(id, "kaiten");
                          await db.accounts.update(id, {
                            kaiten: "",
                            boardIds: [],
                          });
                          await db.boards
                            .where("accountId")
                            .equals(id)
                            .delete();
                          await db.cards.where("accountId").equals(id).delete();
                        })()
                      }
                    >
                      Отключить Kaiten
                    </button>
                  </>
                )}
              </section>
              <section className="panel form">
                <h2>Корпоративная AI-модель</h2>
                <label>
                  API endpoint
                  <input type="url" required value={aiEndpointDraft} onChange={(event) => setAiEndpointDraft(event.target.value)} placeholder="https://llm-ai.inventive.ru/v1/chat/completions" />
                </label>
                <label>
                  Модель
                  <input required value={aiModelDraft} onChange={(event) => setAiModelDraft(event.target.value)} placeholder="local-llm-low" />
                </label>
                <label>
                  API-ключ (если требуется)
                  <input type="password" autoComplete="new-password" value={aiTokenDraft} onChange={(event) => setAiTokenDraft(event.target.value)} placeholder="Оставьте пустым, если ключ не нужен" />
                </label>
                {aiTokenSaved && <p className="connected-service"><span className="green-dot" /> API-ключ сохранён. Оставьте поле пустым, чтобы использовать его.</p>}
                <button className="primary" disabled={busy || !aiEndpointDraft.trim() || !aiModelDraft.trim()} onClick={() => void connectAI()}>
                  Подключить модель
                </button>
                {account?.ai.provider === "openai-compatible" && <p className="muted">Сейчас подключена: {account.ai.model} · {account.ai.endpoint}</p>}
              </section>
              <section className="panel form">
                <h2>Профиль</h2>
                <label>
                  Название профиля
                  <input
                    value={account?.name || ""}
                    onChange={(event) =>
                      account &&
                      void db.accounts.update(id, { name: event.target.value })
                    }
                  />
                </label>
                <fieldset className="workday-settings">
                  <legend>Рабочий день</legend>
                  {(() => {
                    const times = account?.profile.schedule.match(/\d{2}:\d{2}/g) || ["09:00", "18:00"];
                    const workdays = account?.profile.workdays ?? [1, 2, 3, 4, 5];
                    const labels = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];
                    const saveSchedule = (next: [string, string]) => {
                      if (!account) return;
                      void db.accounts.update(id, {
                        profile: { ...account.profile, schedule: `${next[0]}–${next[1]}` },
                      });
                    };
                    return (
                      <>
                        <div className="workday-time-fields">
                          <label>Начало<input type="time" value={times[0]} onChange={(event) => saveSchedule([event.target.value, times[1]])} /></label>
                          <label>Окончание<input type="time" value={times[1]} onChange={(event) => saveSchedule([times[0], event.target.value])} /></label>
                        </div>
                        <div className="workday-days" aria-label="Рабочие дни">
                          {labels.map((label, index) => {
                            const day = index + 1;
                            return <label key={day}><input type="checkbox" checked={workdays.includes(day)} onChange={(event) => {
                              const next = event.target.checked ? [...workdays, day].sort() : workdays.filter((value) => value !== day);
                              if (account) void db.accounts.update(id, { profile: { ...account.profile, workdays: next } });
                            }} />{label}</label>;
                          })}
                        </div>
                        <small className="muted">Время указано для часового пояса профиля: {account?.profile.timezone || "часовой пояс устройства"}.</small>
                      </>
                    );
                  })()}
                </fieldset>
                {account?.kaiten && (
                  <label>
                    ID пользователя Kaiten
                    <input
                      inputMode="numeric"
                      value={account.profile.kaitenId}
                      onChange={(event) =>
                        void db.accounts.update(id, {
                          profile: {
                            ...account.profile,
                            kaitenId: event.target.value.replace(/\D/g, ""),
                          },
                        })
                      }
                    />
                    <small className="muted">
                      ID из API-токена. По нему загружаются ваши карточки.
                    </small>
                  </label>
                )}
                <p className="muted">
                  Данные планировщика и хронометраж хранятся локально на этом
                  устройстве.
                </p>
                <button
                  className="danger"
                  onClick={() =>
                    void (async () => {
                      if (
                        !account ||
                        !(await confirmAction(
                          "Удалить профиль и все его локальные данные?",
                        ))
                      )
                        return;
                      await deleteVault(id);
                      await removeAccount(id);
                      localStorage.removeItem("activeAccount");
                      setActiveId("");
                    })()
                  }
                >
                  Удалить профиль
                </button>
              </section>
              {desktop && (
                <section className="panel form">
                  <h2>Приложение</h2>
                  <p>Версия {desktopUpdate.version || "—"}</p>
                  <button
                    disabled={desktopUpdate.working || desktopUpdate.ready}
                    onClick={() => void desktopUpdate.checkUpdates()}
                  >
                    Проверить обновления
                  </button>
                  {desktopUpdate.ready && (
                    <button
                      className="primary"
                      onClick={() => void desktopUpdate.install(true)}
                    >
                      Установить обновление
                    </button>
                  )}
                  {desktopUpdate.message && (
                    <p role="status">{desktopUpdate.message}</p>
                  )}
                </section>
              )}
            </div>
          )}
          {workdayStartDate && account && (
            <div className="workday-modal-backdrop">
              <section className="workday-modal" role="dialog" aria-modal="true" aria-labelledby="workday-start-heading">
                <span className="home-create-kicker">Планировщик</span>
                <h2 id="workday-start-heading">Рабочий день начался</h2>
                <p>Выберите задачи на сегодня. После старта сразу включится таймер первой выбранной задачи.</p>
                <div className="workday-task-list">
                  {workdayCandidateKeys.map((taskKey) => {
                    const task = tasks.find((item) => item.key === taskKey);
                    if (!task || task.completedAt || task.excludedFromPlanner) return null;
                    const selectedIndex = workdayTaskKeys.indexOf(task.key);
                    return (
                      <div className="workday-task-row" key={task.key}>
                        <label><input type="checkbox" checked={selectedIndex >= 0} onChange={(event) => setWorkdayTaskKeys((current) => event.target.checked ? [...current, task.key] : current.filter((key) => key !== task.key))} /><span><strong>{plannerTaskTitle(task)}</strong><small>{task.plannedStartAt ? new Date(task.plannedStartAt).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }) : "Без времени"}{task.estimatedMinutes ? ` · оценка ${task.estimatedMinutes} мин` : ""}</small></span></label>
                        {selectedIndex >= 0 && <div className="workday-order-actions">
                          <button type="button" aria-label="Выше" disabled={selectedIndex === 0} onClick={() => setWorkdayTaskKeys((current) => { const next = [...current]; [next[selectedIndex - 1], next[selectedIndex]] = [next[selectedIndex], next[selectedIndex - 1]]; return next; })}>↑</button>
                          <button type="button" aria-label="Ниже" disabled={selectedIndex === workdayTaskKeys.length - 1} onClick={() => setWorkdayTaskKeys((current) => { const next = [...current]; [next[selectedIndex + 1], next[selectedIndex]] = [next[selectedIndex], next[selectedIndex + 1]]; return next; })}>↓</button>
                        </div>}
                      </div>
                    );
                  })}
                  {workdayTaskKeys.length === 0 && <p className="muted">{workdayCandidateKeys.length ? "Отметьте хотя бы одну задачу, чтобы начать день." : "В планировщике пока нет активных задач."}</p>}
                </div>
                <div className="workday-modal-actions">
                  <button type="button" onClick={deferWorkdayStart}>Позже</button>
                  <button type="button" className="primary" disabled={!workdayTaskKeys.length || workdayStartBusy} onClick={() => void beginWorkday()}>{workdayStartBusy ? "Запускаю…" : "Начать день и запустить таймер"}</button>
                </div>
              </section>
            </div>
          )}
          {idlePromptOpen && account && !runningTimer && !workdayStartDate && (
            <div className="workday-modal-backdrop">
              <section className="workday-modal" role="dialog" aria-modal="true" aria-labelledby="idle-task-heading">
                <span className="home-create-kicker">Планировщик</span>
                <h2 id="idle-task-heading">Нет задач в работе</h2>
                <p>Выберите задачу и начните работать по ней. Таймер запустится локально; карточки Kaiten не изменятся.</p>
                <div className="workday-task-list">
                  {activeTasks.map((task) => (
                    <div className="workday-task-row" key={task.key}>
                      <span><strong>{plannerTaskTitle(task)}</strong><small>{task.plannedStartAt ? `По плану с ${new Date(task.plannedStartAt).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}` : task.due ? `Срок ${task.due}` : "Без срока"}{task.estimatedMinutes ? ` · оценка ${task.estimatedMinutes} мин` : ""}</small></span>
                      <button type="button" className="primary" disabled={idlePromptBusy} onClick={() => void startTaskFromIdlePrompt(task)}>Начать</button>
                    </div>
                  ))}
                  {activeTasks.length === 0 && <p className="muted">В планировщике нет активных задач. Откройте его, чтобы добавить задачу.</p>}
                </div>
                <div className="workday-modal-actions">
                  <button type="button" onClick={snoozeIdlePrompt}>Напомнить через 30 минут</button>
                  <button type="button" className="primary" onClick={() => { setIdlePromptOpen(false); setPage("planner"); }}>Открыть планировщик</button>
                </div>
              </section>
            </div>
          )}
          {endPromptOpen && activeWorkday && (
            <div className="workday-modal-backdrop">
              <section className="workday-modal" role="dialog" aria-modal="true" aria-labelledby="workday-end-heading">
                <span className="home-create-kicker">Контроллер рабочего дня</span>
                <h2 id="workday-end-heading">Подведём итоги дня?</h2>
                <div className="workday-day-stats">
                  <div><strong>{formatTime(workdayTrackedMs)}</strong><small>учтено времени</small></div>
                  <div><strong>{workdayCompletedCount}</strong><small>задач выполнено</small></div>
                </div>
                <p>Выберите незавершённые задачи, которые перенести на завтра:</p>
                <div className="workday-task-list">
                  {activeWorkday.taskKeys.map((taskKey) => {
                    const task = tasks.find((item) => item.key === taskKey);
                    if (!task || task.completedAt) return null;
                    return <div className="workday-task-row" key={task.key}><label><input type="checkbox" checked={workdayCarryKeys.includes(task.key)} onChange={(event) => setWorkdayCarryKeys((current) => event.target.checked ? [...current, task.key] : current.filter((key) => key !== task.key))} /><span><strong>{plannerTaskTitle(task)}</strong><small>Останется в планировщике{task.due ? ` · текущий срок ${task.due}` : ""}</small></span></label></div>;
                  })}
                  {!activeWorkday.taskKeys.some((taskKey) => {
                    const task = tasks.find((item) => item.key === taskKey);
                    return task && !task.completedAt;
                  }) && <p className="muted">Все задачи плана завершены.</p>}
                </div>
                <div className="workday-modal-actions">
                  <button type="button" onClick={continueWorkdayAfterSummary}>Продолжить работу · напомнить через 30 мин</button>
                  <button type="button" className="primary" onClick={() => void finishWorkday()}>Завершить день</button>
                </div>
                <small className="muted">При завершении таймер остановится. Перенос изменит только локальный планировщик.</small>
              </section>
            </div>
          )}
          {transitionPromptOpen && !endPromptOpen && nextWorkdayTask && (
            <div className="workday-modal-backdrop">
              <section className="workday-modal" role="dialog" aria-modal="true" aria-labelledby="workday-transition-heading">
                <span className="home-create-kicker">Контроллер рабочего дня</span>
                <h2 id="workday-transition-heading">Пора перейти к следующей задаче?</h2>
                <p className="workday-transition-current">Сейчас: {plannerTaskTitle(currentWorkdayTask || nextWorkdayTask)}</p>
                <p className="workday-transition-next">Далее: <strong>{plannerTaskTitle(nextWorkdayTask)}</strong>{nextWorkdayTask.plannedStartAt ? ` · ${new Date(nextWorkdayTask.plannedStartAt).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}` : ""}</p>
                <div className="workday-modal-actions">
                  <button type="button" onClick={skipNextWorkdayTask}>Пропустить следующую</button>
                  <button type="button" onClick={continueCurrentWorkdayTask}>Продолжить текущую · напомнить через 15 мин</button>
                  {overrunExceeded && <button type="button" onClick={openReschedulePreview}>Перепланировать остаток дня</button>}
                  <button type="button" className="primary" onClick={() => void switchToNextWorkdayTask()}>Переключиться и запустить таймер</button>
                </div>
              </section>
            </div>
          )}
          {reschedulePreviewOpen && (
            <div className="workday-modal-backdrop">
              <section className="workday-modal reschedule-modal" role="dialog" aria-modal="true" aria-labelledby="reschedule-heading">
                <span className="home-create-kicker">Перепланирование дня</span>
                <h2 id="reschedule-heading">Предлагаю обновить расписание</h2>
                <p className="muted">Порядок задач сохранён. Расчёт начинается сейчас; задачи без оценки занимают 45 минут.</p>
                <div className="workday-task-list reschedule-list">
                  {rescheduleRows.map((row) => (
                    <div className={`reschedule-row${row.fits ? "" : " is-outside"}`} key={row.task.key}>
                      <strong>{plannerTaskTitle(row.task)}</strong>
                      <span>{row.fits
                        ? `${new Date(row.startAt).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}–${new Date(row.endAt).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })} · ${row.durationMinutes} мин`
                        : `Не помещается до конца рабочего дня · ${row.durationMinutes} мин`}</span>
                    </div>
                  ))}
                  {!rescheduleRows.length && <p className="muted">После текущей задачи больше нет незавершённых задач рабочего плана.</p>}
                </div>
                <small className="muted">Будут изменены только локальные времена задач, Kaiten не меняется.</small>
                <div className="workday-modal-actions">
                  <button type="button" onClick={() => setReschedulePreviewOpen(false)}>Отмена</button>
                  <button type="button" className="primary" disabled={!rescheduleRows.some((row) => row.fits) || rescheduleBusy} onClick={() => void applyReschedule()}>
                    {rescheduleBusy ? "Сохраняю…" : "Применить расписание"}
                  </button>
                </div>
              </section>
            </div>
          )}
          {overrunPromptOpen && !reschedulePreviewOpen && !transitionPromptOpen && !endPromptOpen && runningTimer && runningTask && (
            <div
              className="overrun-modal-backdrop"
              onMouseDown={(event) => {
                if (event.target === event.currentTarget) snoozeOverrun();
              }}
            >
              <section
                className="overrun-modal"
                role="dialog"
                aria-modal="true"
                aria-labelledby="overrun-modal-heading"
              >
                <div className="overrun-modal-heading">
                  <div>
                    <span className="home-create-kicker">Бот-помощник</span>
                    <h2 id="overrun-modal-heading">Задача вышла за оценку</h2>
                  </div>
                  <button
                    className="icon"
                    type="button"
                    aria-label="Отложить на 30 минут"
                    onClick={snoozeOverrun}
                  >
                    ×
                  </button>
                </div>
                <p className="overrun-task-title">{plannerTaskTitle(runningTask)}</p>
                <p className="overrun-modal-copy">
                  Таймер идёт {formatTime(now - runningTimer.startedAt)}, оценка —{" "}
                  {formatTime(runningTask.estimatedMinutes! * 60_000)}. Что делаем дальше?
                </p>
                <div className="overrun-modal-actions">
                  <button className="primary" type="button" onClick={snoozeOverrun}>
                    Продолжить ещё 30 минут
                  </button>
                  {activeWorkday && activeWorkday.taskKeys.slice(activeWorkday.currentIndex + 1).some((taskKey) => {
                    const task = tasks.find((item) => item.key === taskKey);
                    return task && !task.completedAt;
                  }) && (
                    <button type="button" onClick={openReschedulePreview}>Перепланировать остаток дня</button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      snoozeOverrun();
                      editTask(runningTask);
                    }}
                  >
                    Пересмотреть задачу
                  </button>
                </div>
                <small className="muted">
                  Закрытие окна тоже отложит вопрос на 30 минут. Таймер продолжает идти.
                </small>
              </section>
            </div>
          )}
          <p className="muted sync-status">
            {cursors.find((cursor) => cursor.service === "Kaiten")?.error ||
              (account?.kaiten
                ? "Синхронизация Kaiten работает локально по расписанию."
                : "Подключите Kaiten, чтобы загружать карточки.")}
          </p>
        </div>
      </main>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
