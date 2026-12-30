import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { QRCodeSVG } from "qrcode.react";
import { disable as disableAutostart, enable as enableAutostart, isEnabled as isAutostartEnabled } from "@tauri-apps/plugin-autostart";
import { useLiveQuery } from "dexie-react-hooks";
import {
  Activity,
  AtSign,
  Bell,
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Video,
  ExternalLink,
  House,
  Inbox,
  LayoutGrid,
  ListTodo,
  MessageCircle,
  Settings,
  Shield,
  SlidersHorizontal,
  Sparkles,
  RefreshCw,
  Download,
  Search,
  PanelRight,
  Plus,
  Clock,
  TriangleAlert,
  BarChart3,
  Plug,
  Menu,
  Check,
  Rows3,
} from "lucide-react";
import { db, removeAccount } from "../database";
import { demo } from "../database/demo";
import {
  newAccount,
  type Account,
  type Profile,
  type Message,
  type Card,
  type Board,
  type PlannerTask,
  type PromptTemplate,
} from "../types";
import {
  grant,
  setSecret,
  clearServiceSecret,
  secret,
  setRememberAuthorization,
  yandexAuthorization,
} from "../security";
import {
  saveVault,
  unlockVault,
  deleteVault,
  excludeVaultSecret,
} from "../security/vault";
import {
  beginOAuth,
  finishOAuth,
  pendingOAuthUrl,
  yandexClientId,
} from "../integrations/yandex/oauth";
import * as yandex from "../integrations/yandex";
import * as kaiten from "../integrations/kaiten";
import { answer } from "../ai";
import { report, csv, markdown, download } from "../reports";
import { badge } from "../notifications";
import { classify, hasDirectMention } from "../monitoring/classify";
import { desktop, platformStorage, openExternal, confirmAction } from "../platform";
import { useDesktopUpdates } from "../platform/updates";
import { awaitSync, sync as syncAccount, tick } from "../monitoring/sync";
import "./style.css";
const mode = document.body.dataset.mode || "index";
const extension = !desktop && !!globalThis.chrome?.runtime?.id;
const installed = desktop || extension;
const allSections = [
  ["home", "Главная", House],
  ["meetings", "Поручения и договорённости", Video],
  ["mentions", "Мои упоминания", AtSign],
  ["incidents", "Инциденты", TriangleAlert],
  ["messages", "Сообщения", MessageCircle],
  ["kaiten", "Мои задачи", ListTodo],
  ["overdue", "Просроченные задачи", Clock],
  ["planner", "Планировщик", CalendarDays],
  ["assistant", "ИИ-помощник", Sparkles],
  ["reports", "Отчёты", BarChart3],
  ["notifications", "Уведомления", Bell],
  ["integrations", "Интеграции", Plug],
  ["settings", "Настройки", Settings],
  ["diagnostics", "Диагностика", Shield],
] as const;
const sections = extension
  ? allSections.filter(([page]) => !["reports", "diagnostics"].includes(page))
  : allSections;
type SelectionRequest = { id: string; action: string; text: string; expires: number };
const labels: Record<string, string> = {
  mentions: "Упоминание",
  questions: "Вопрос",
  assignments: "Поручение",
  commitments: "Обещание",
  incidents: "Инцидент",
  messages: "Сообщение",
};
const fmt = (time: number) =>
  new Date(time).toLocaleString("ru-RU", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
const localDayKey = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
const localDateTimeValue = (time: number) => {
  const date = new Date(time);
  return `${localDayKey(date)}T${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
};
const overdue = (c: Card) =>
  !c.done && !!c.due && Date.parse(c.due) < Date.now();
function App() {
  const [active, setActive] = useState(localStorage.getItem("active") || "");
  const [page, setPage] = useState(mode === "options" ? "settings" : extension && new URLSearchParams(location.search).get("page") === "notifications" ? "notifications" : "home");
  const [selection, setSelection] = useState<SelectionRequest>();
  useEffect(() => {
    if (!extension) return;
    const requestId = new URLSearchParams(location.search).get("selection");
    if (!requestId || !/^[0-9a-f-]{36}$/i.test(requestId)) return;
    const key = "selection:" + requestId;
    void chrome.storage.session.get(key).then(async (values) => {
      const request = values[key] as SelectionRequest | undefined;
      if (!request || request.expires < Date.now()) return;
      setSelection({ ...request, id: requestId });
      setPage("assistant");
      await chrome.storage.session.remove(key);
      history.replaceState(null, "", location.pathname);
    }).catch(() => undefined);
  }, []);
  const [theme, setTheme] = useState(localStorage.getItem("theme") || "light");
  const [search, setSearch] = useState("");
  const [messageLimit, setMessageLimit] = useState(100);
  const [messageLoadProgress, setMessageLoadProgress] = useState<number | null>(null);
  const [cardLimit, setCardLimit] = useState(100);
  const [taskView, setTaskView] = useState<"list" | "tiles">(() =>
    localStorage.getItem("taskView") === "list" ? "list" : "tiles",
  );
  const [days, setDays] = useState(1);
  const [chatFilter, setChatFilter] = useState("");
  const [meetingChat, setMeetingChat] = useState("all");
  const [meetingDay, setMeetingDay] = useState("latest");
  const [meetingCategory, setMeetingCategory] = useState("all");
  const [meetingStatus, setMeetingStatus] = useState<"open" | "resolved">("open");
  const [focusedMessageKey, setFocusedMessageKey] = useState("");
  const [replyToKey, setReplyToKey] = useState("");
  const [replyDraft, setReplyDraft] = useState("");
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [onlineMessages, setOnlineMessages] = useState<Message[]>([]);
  const [onlineCards, setOnlineCards] = useState<Card[]>([]);
  const [onlineBoards, setOnlineBoards] = useState<Board[]>([]);
  const [onlineChats, setOnlineChats] = useState<import("../types").Chat[]>([]);
  const [onlineProgress, setOnlineProgress] = useState<number | null>(null);
  const desktopUpdate = useDesktopUpdates(busy);
  const [updateBusy, setUpdateBusy] = useState(false);
  const [updateMessage, setUpdateMessage] = useState("");
  const [updateRelease, setUpdateRelease] = useState<{
    version: string;
    url: string;
  }>();
  const [nav, setNav] = useState(false);
  const loadedAccounts = useLiveQuery(() => db.accounts.toArray(), []);
  const accounts = loadedAccounts || [];
  const demoAvailable = !installed || accounts.some(
    (account) => !account.demo && account.yandex && account.kaiten && account.setupCompleted !== false,
  );
  const availableAccounts = demoAvailable
    ? accounts
    : accounts.filter((account) => !account.demo);
  const a = availableAccounts.find((account) => account.id === active) || availableAccounts[0];
  const id = a?.id || "";
  const rememberAuthorization = useLiveQuery(
    async () => !!(await db.rememberedAuth.get(id)),
    [id],
    false,
  );
  const messages = onlineMessages
    .filter((message) => message.accountId === id)
    .filter((message) => page !== "reports" || message.time >= Date.now() - days * 86400000)
    .slice(0, page === "home" ? 100 : ["meetings", "reports"].includes(page) ? onlineMessages.length : messageLimit);
  const cards = onlineCards.filter((card) => card.accountId === id);
  const messageCounts = (() => {
    const counts: Record<string, number> = { $total: 0, $meeting: 0 };
    for (const message of onlineMessages.filter((item) => item.accountId === id)) {
      counts.$total++;
      if (message.resolved) continue;
      if (["questions", "assignments", "commitments"].some((category) => message.category.includes(category as Message["category"][number]))) counts.$meeting++;
      for (const category of message.category)
        counts[category] = (counts[category] || 0) + 1;
    }
    return counts;
  })();
  const accountMessageTotal = onlineMessages.filter((message) => message.accountId === id).length;
  async function loadAllMessages() {
    if (messageLoadProgress !== null || messageLimit >= accountMessageTotal) return;
    let limit = messageLimit;
    setMessageLoadProgress(Math.min(100, Math.round((limit / Math.max(1, accountMessageTotal)) * 100)));
    while (limit < accountMessageTotal) {
      limit = Math.min(accountMessageTotal, limit + 500);
      setMessageLimit(limit);
      setMessageLoadProgress(Math.round((limit / Math.max(1, accountMessageTotal)) * 100));
      if (limit < accountMessageTotal) await new Promise<void>((resolve) => window.setTimeout(resolve, 16));
    }
    setMessageLoadProgress(null);
  }
  const taskCounts = (() => {
    if (!a) return { mine: 0, overdue: 0, needsSync: false, total: 0 };
    const all = cards;
    const mine = all.filter((card) => kaiten.isMyTask(a, card));
    const needsSync = mine.some((card) =>
      card.responsibleId === undefined || card.participantIds === undefined,
    );
    return {
      mine: mine.length,
      overdue: mine.filter(overdue).length,
      needsSync: needsSync || !a.profile.kaitenId.trim(),
      total: all.length,
    };
  })();
  const notices =
    useLiveQuery(
      async () =>
        (await db.notifications.where("accountId").equals(id).toArray()).filter(
          (notice) => !notice.read,
        ),
      [id],
    ) || [];
  const cursors =
    useLiveQuery(
      () => db.cursors.where("accountId").equals(id).toArray(),
      [id],
    ) || [];
  const boards = onlineBoards.filter((board) => board.accountId === id);
  const messageLinks = useLiveQuery(
    () => db.links.where("accountId").equals(id).toArray(),
    [id],
  ) || [];
  const chats = onlineChats.filter((chat) => chat.accountId === id && !yandex.isShortMeetingChat(chat.name));
  const plannerTasks = useLiveQuery(
    async () => (await db.plannerTasks.where("accountId").equals(id).sortBy("updatedAt")).reverse(),
    [id],
  ) || [];
  const kaitenCompletions = useLiveQuery(
    () => db.kaitenCompletions.where("accountId").equals(id).toArray(),
    [id],
  ) || [];
  const plannerReportSettings = useLiveQuery(
    () => db.plannerReportSettings.get(id),
    [id],
  );
  const [plannerTitle, setPlannerTitle] = useState("");
  const [plannerDescription, setPlannerDescription] = useState("");
  const [plannerDue, setPlannerDue] = useState("");
  const [plannerReminder, setPlannerReminder] = useState("");
  const [plannerEditingKey, setPlannerEditingKey] = useState("");
  const [plannerBoardId, setPlannerBoardId] = useState(0);
  const [plannerColumnId, setPlannerColumnId] = useState(0);
  const [plannerBoardSearch, setPlannerBoardSearch] = useState("");
  const [autoStartEnabled, setAutoStartEnabled] = useState(false);
  const [plannerMonth, setPlannerMonth] = useState(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const [plannerSelectedDay, setPlannerSelectedDay] = useState(() => localDayKey(new Date()));
  const [plannerView, setPlannerView] = useState<"day" | "today" | "upcoming" | "unscheduled" | "all">("all");
  const plannerMonthOffset = (plannerMonth.getDay() + 6) % 7;
  const plannerCalendarCells: (Date | undefined)[] = [
    ...Array.from({ length: plannerMonthOffset }, () => undefined),
    ...Array.from(
      { length: new Date(plannerMonth.getFullYear(), plannerMonth.getMonth() + 1, 0).getDate() },
      (_, index) => new Date(plannerMonth.getFullYear(), plannerMonth.getMonth(), index + 1),
    ),
  ];
  const [draft, setDraft] = useState<Message>();
  const [edit, setEdit] = useState<Card>();
  const [title, setTitle] = useState("");
  const [due, setDue] = useState("");
  const [boardId, setBoardId] = useState(0);
  const [columnId, setColumnId] = useState(0);
  const [responsible, setResponsible] = useState("");
  const [urgent, setUrgent] = useState(false);
  const [comment, setComment] = useState("");
  const [cardComments, setCardComments] = useState<
    { id: number; text: string }[]
  >([]);
  const [kaitenUsers, setKaitenUsers] = useState<kaiten.KaitenUser[]>([]);
  const [kaitenTasks, setKaitenTasks] = useState<{ accountId: string; cards: Card[] }>();
  const [kaitenTasksLoading, setKaitenTasksLoading] = useState(false);
  const [kaitenTasksReload, setKaitenTasksReload] = useState(0);
  const [taskRole, setTaskRole] = useState<kaiten.TaskRole>("any");
  const [kaitenBoardFilter, setKaitenBoardFilter] = useState("all");
  const [kaitenColumnFilter, setKaitenColumnFilter] = useState("all");
  const [kaitenCardFilter, setKaitenCardFilter] = useState("all");
  const [showHiddenKaitenCards, setShowHiddenKaitenCards] = useState(false);
  const [hiddenKaitenCardIds, setHiddenKaitenCardIds] = useState<number[]>([]);
  async function loadOnlineData(account: Account) {
    setOnlineProgress(0);
    setStatus("");
    try {
      await syncAccount(account, true);
      const [chatList, storedMessages, storedCards, storedBoards, serviceCursors] = await Promise.all([
        db.chats.where("accountId").equals(account.id).toArray(),
        db.messages.where("accountId").equals(account.id).toArray(),
        db.cards.where("accountId").equals(account.id).toArray(),
        db.boards.where("accountId").equals(account.id).toArray(),
        db.cursors.where("accountId").equals(account.id).toArray(),
      ]);
      setOnlineChats(chatList);
      setOnlineMessages(storedMessages.sort((left, right) => right.time - left.time));
      setOnlineCards(storedCards);
      setKaitenTasks({ accountId: account.id, cards: storedCards });
      setOnlineBoards(storedBoards);
      const errors = serviceCursors.filter((cursor) => !cursor.service.startsWith("chat:") && cursor.error);
      if (errors.length) setStatus(errors.map((cursor) => `${cursor.service}: ${cursor.error}`).join(" · "));
      setOnlineProgress(100);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Не удалось загрузить данные онлайн");
    } finally {
      window.setTimeout(() => setOnlineProgress(null), 1200);
    }
  }
  useEffect(() => {
    setOnlineMessages([]);
    setOnlineCards([]);
    setOnlineBoards([]);
    setOnlineChats([]);
    if (a && !a.demo) void loadOnlineData(a);
    else if (a?.demo) {
      void Promise.all([
        db.messages.where("accountId").equals(a.id).toArray().then(setOnlineMessages),
        db.cards.where("accountId").equals(a.id).toArray().then(setOnlineCards),
        db.boards.where("accountId").equals(a.id).toArray().then(setOnlineBoards),
        db.chats.where("accountId").equals(a.id).toArray().then(setOnlineChats),
      ]);
    }
  }, [a?.id]);
  useEffect(() => {
    if (!desktop || !a || a.demo) return;
    let running = false;
    const refreshMessages = async () => {
      if (running) return;
      running = true;
      try {
        await syncAccount(a);
        await tick();
        const [storedMessages, storedCards, serviceCursors] = await Promise.all([
          db.messages.where("accountId").equals(a.id).toArray(),
          db.cards.where("accountId").equals(a.id).toArray(),
          db.cursors.where("accountId").equals(a.id).toArray(),
        ]);
        setOnlineMessages((current) => [
          ...current.filter((message) => message.accountId !== a.id),
          ...storedMessages,
        ]);
        setOnlineCards((current) => [...current.filter((card) => card.accountId !== a.id), ...storedCards]);
        setKaitenTasks({ accountId: a.id, cards: storedCards });
        const errors = serviceCursors.filter((cursor) => !cursor.service.startsWith("chat:") && cursor.error);
        setStatus(errors.map((cursor) => `${cursor.service}: ${cursor.error}`).join(" · "));
      } catch {
        setStatus("Не удалось обновить состояние мониторинга. Проверьте подключения в диагностике.");
      } finally {
        running = false;
      }
    };
    const timer = window.setInterval(() => void refreshMessages(), 60000);
    const onWake = () => { if (document.visibilityState === "visible") void refreshMessages(); };
    window.addEventListener("focus", onWake);
    document.addEventListener("visibilitychange", onWake);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", onWake);
      document.removeEventListener("visibilitychange", onWake);
    };
  }, [a?.id, a?.demo, a?.enabled, a?.interval, a?.yandex, a?.kaiten]);
  useEffect(() => {
    let hiddenIds: number[] = [];
    try {
      const saved = JSON.parse(id ? localStorage.getItem("hiddenKaitenCards:" + id) || "[]" : "[]");
      if (Array.isArray(saved)) hiddenIds = saved.filter((value): value is number => Number.isInteger(value));
    } catch {
      // Ignore damaged local preferences and keep the card list visible.
    }
    setHiddenKaitenCardIds(hiddenIds);
    setKaitenBoardFilter("all");
    setKaitenColumnFilter("all");
    setKaitenCardFilter("all");
    setShowHiddenKaitenCards(false);
  }, [id]);
  const [question, setQuestion] = useState("");
  const [result, setResult] = useState("");
  const [templateName, setTemplateName] = useState("");
  const [templatePrompt, setTemplatePrompt] = useState("");
  const [editingTemplate, setEditingTemplate] = useState("");
  const [templateEditorOpen, setTemplateEditorOpen] = useState(false);
  const promptTemplates = useLiveQuery(
    () => id ? db.promptTemplates.where("accountId").equals(id).sortBy("updatedAt") : Promise.resolve([] as PromptTemplate[]),
    [id],
    [],
  );
  const [reportKind, setReportKind] = useState("all");
  const [windowId, setWindowId] = useState<number>();
  const [setupOpen, setSetupOpen] = useState(false);
  const [manualSetupStep, setSetupStep] = useState(0);
  const setupRequired = installed && (
    !a || (!a.demo && (!a.yandex || !a.kaiten || a.setupCompleted === false))
  );
  const setupInTab = mode === "popup" || mode === "sidepanel";
  const setupStep = setupRequired
    ? !a?.yandex
      ? 0
      : !a.kaiten
        ? 1
        : 2
    : manualSetupStep;
  const [setupKaitenUrl, setSetupKaitenUrl] = useState("");
  const [setupKaitenToken, setSetupKaitenToken] = useState("");
  useEffect(() => {
    if (page !== "messages" || !focusedMessageKey) return;
    const target = document.getElementById("message-" + CSS.escape(focusedMessageKey));
    if (!target) return;
    target.scrollIntoView({ behavior: "smooth", block: "center" });
    const timer = window.setTimeout(() => setFocusedMessageKey(""), 2800);
    return () => window.clearTimeout(timer);
  }, [page, focusedMessageKey, messages, chatFilter]);
  useEffect(() => {
    if (!a?.kaiten || a.demo) {
      setKaitenUsers([]);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const token = await secret(a.id, "kaiten");
        if (!token) return;
        const latestUsers = await kaiten.users(a, token);
        if (!cancelled) setKaitenUsers(latestUsers);
      } catch {
        if (!cancelled) setKaitenUsers([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [a?.id, a?.kaiten, a?.demo]);
  useEffect(() => {
    if (page !== "kaiten" || !a || a.demo || !a.kaiten) return;
    let cancelled = false;
    setKaitenTasksLoading(true);
    void (async () => {
      try {
        const token = await secret(a.id, "kaiten");
        if (!token) throw new Error("Не удалось получить авторизацию Kaiten");
        const userId = a.profile.kaitenId.trim() || String((await kaiten.currentUser(a, token)).id);
        if (!a.profile.kaitenId.trim()) {
          await db.accounts.update(a.id, { "profile.kaitenId": userId });
        }
        const latest = await kaiten.myActiveCards(a, token, userId);
        if (cancelled) return;
        setKaitenTasks({ accountId: a.id, cards: latest });
        setOnlineCards(latest);
      } catch {
        if (!cancelled) setStatus("Не удалось загрузить личные задачи из Kaiten. Проверьте подключение и повторите обновление.");
      } finally {
        if (!cancelled) setKaitenTasksLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [page, a?.id, a?.kaiten, a?.demo, kaitenTasksReload]);
  useEffect(() => {
    if (extension && mode === "popup")
      void chrome.windows.getCurrent().then((w) => setWindowId(w.id));
  }, []);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("theme", theme);
  }, [theme]);
  useEffect(() => {
    if (!desktop) return;
    let active = true;
    void isAutostartEnabled()
      .then((enabled) => { if (active) setAutoStartEnabled(enabled); })
      .catch(() => { if (active) setStatus("Не удалось прочитать настройку запуска вместе с Windows"); });
    return () => { active = false; };
  }, []);
  async function setAutoStart(enabled: boolean) {
    if (enabled) await enableAutostart();
    else await disableAutostart();
    setAutoStartEnabled(enabled);
  }
  useEffect(() => {
    function accountChanged(event: StorageEvent) {
      if (event.key === "active") setActive(event.newValue || "");
    }
    window.addEventListener("storage", accountChanged);
    return () => window.removeEventListener("storage", accountChanged);
  }, []);
  useEffect(() => {
    if (!extension) return;
    const installAvailableUpdate = (details: { version: string }) => {
      setUpdateMessage(`Приложение загружает версию ${details.version} и перезапустит его.`);
      window.setTimeout(() => chrome.runtime.reload(), 700);
    };
    chrome.runtime.onUpdateAvailable.addListener(installAvailableUpdate);
    return () =>
      chrome.runtime.onUpdateAvailable.removeListener(installAvailableUpdate);
  }, []);
  async function openSetupTab() {
    const url = chrome.runtime.getURL("index.html");
    const contexts = await chrome.runtime.getContexts?.({
      contextTypes: ["TAB"],
      documentUrls: [url],
    });
    const existing = contexts?.find((context) => context.tabId >= 0);
    if (existing) {
      await chrome.tabs.update(existing.tabId, { active: true });
      await chrome.windows.update(existing.windowId, { focused: true });
    } else await chrome.tabs.create({ url });
  }
  useEffect(() => {
    if (loadedAccounts && setupRequired && setupInTab)
      void openSetupTab().catch(() => setStatus("Не удалось открыть страницу подключения"));
  }, [!!loadedAccounts, setupRequired]);
  function switchAccount(id: string) {
    setActive(id);
    localStorage.setItem("active", id);
    setTaskRole("any");
    setMessageLimit(100);
    setCardLimit(100);
    setPlannerEditingKey("");
    setPlannerTitle("");
    setPlannerDescription("");
    setPlannerDue("");
    setPlannerReminder("");
    setPlannerBoardId(0);
    setPlannerColumnId(0);
    setResult("");
    if (extension) {
      setDraft(undefined);
      setEdit(undefined);
      setChatFilter("");
    }
  }
  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    setStatus("");
    try {
      await fn();
      setStatus("Готово");
    } catch (e) {
      setStatus(e instanceof Error ? e.message : "Ошибка операции");
    } finally {
      setBusy(false);
    }
  }
  async function checkForUpdates() {
    setUpdateBusy(true);
    setUpdateMessage("");
    setUpdateRelease(undefined);
    try {
      if (!extension) throw Error("Эта функция доступна в установленном приложении");
      try {
        const update = await chrome.runtime.requestUpdateCheck();
        if (update.status === "update_available") {
          setUpdateMessage(`Найдена версия ${update.version}; браузер готовит установку.`);
          return;
        }
      } catch {
        // Unpacked installs do not have a browser-store update source.
      }
      const response = await fetch(
        "https://api.github.com/repos/KOSMOS3131/chat-AI/releases/latest",
        { headers: { Accept: "application/vnd.github+json" } },
      );
      if (response.status === 404) {
        setUpdateMessage("Релизы пока не опубликованы на GitHub.");
        return;
      }
      if (!response.ok) throw Error(`GitHub вернул ошибку ${response.status}`);
      const release = (await response.json()) as {
        tag_name: string;
        html_url: string;
        assets: { name: string; browser_download_url: string }[];
      };
      const version = release.tag_name.replace(/^v/, "");
      const parts = (value: string) => value.split(".").map(Number);
      const currentParts = parts(chrome.runtime.getManifest().version);
      const latestParts = parts(version);
      const newer = latestParts.some((part, index) => {
        for (let i = 0; i < index; i++) {
          if (latestParts[i] !== currentParts[i]) return false;
        }
        return part > (currentParts[index] || 0);
      });
      if (!newer) {
        setUpdateMessage(`Установлена последняя версия (${version}).`);
        return;
      }
      const asset = release.assets.find(
        (item) => item.name === `AIChatManager-${release.tag_name}.zip`,
      );
      if (!asset) {
        setUpdateMessage(`Найдена версия ${version}, но ZIP ещё не приложен к релизу.`);
        return;
      }
      setUpdateRelease({ version, url: asset.browser_download_url });
      setUpdateMessage(`Доступна новая версия ${version}.`);
    } catch (error) {
      setUpdateMessage(
        error instanceof Error ? error.message : "Не удалось проверить обновления.",
      );
    } finally {
      setUpdateBusy(false);
    }
  }
  useEffect(() => {
    if (!extension) return;
    void checkForUpdates();
  }, [extension]);
  const save = (patch: Partial<Account>) =>
    a ? db.accounts.update(a.id, patch) : Promise.resolve(0);
  const rememberAuthorizationControl = (
    <>
      <label className="check">
        <input
          type="checkbox"
          checked={rememberAuthorization}
          disabled={!installed || !a || a.demo || busy}
          onChange={(e) => {
            const enabled = e.target.checked;
            void run(() => setRememberAuthorization(id, enabled));
          }}
        />
        Запомнить авторизацию
      </label>
      <p className="muted">
        Телемост и Kaiten подключатся автоматически после перезапуска приложения.
        Токены шифруются и сохраняются в текущем профиле пользователя. Любой, кто
        имеет доступ к этому профилю, сможет пользоваться подключёнными сервисами.
      </p>
    </>
  );
  const requiresAuthorization = (service: string) =>
    cursors.some(
      (cursor) =>
        cursor.service === service &&
        cursor.error.startsWith("Нужна повторная авторизация"),
    );
  function navigate(p: string) {
    setPage(p);
    setNav(false);
    setSearch("");
    setChatFilter("");
    setTaskRole("any");
    setMessageLimit(100);
    setCardLimit(100);
  }
  const visibleCardSource = page === "kaiten" && kaitenTasks?.accountId === id
    ? kaitenTasks.cards
    : cards;
  const myTasks = a ? visibleCardSource.filter((card) => kaiten.isMyTask(a, card)) : [];
  const orderedTasks = extension ? [...myTasks].sort((a, b) =>
    Number(a.done) - Number(b.done) ||
    (Date.parse(a.due) || Infinity) - (Date.parse(b.due) || Infinity) ||
    b.priority - a.priority) : myTasks;
  const matchesCard = (card: Card) => !search || [card.title, card.description, String(card.id)].join(" ").toLowerCase().includes(search.toLowerCase());
  const visibleTasks = a ? orderedTasks.filter((card) =>
    kaiten.isMyTask(a, card, taskRole) &&
    (page !== "overdue" || overdue(card)) &&
    (page !== "kaiten" || (kaitenBoardFilter === "all" || String(card.boardId) === kaitenBoardFilter)) &&
    (page !== "kaiten" || (kaitenColumnFilter === "all" || String(card.columnId) === kaitenColumnFilter)) &&
    (page !== "kaiten" || kaitenCardFilter === "all" ||
      (kaitenCardFilter === "blocked" && card.blocked) ||
      (kaitenCardFilter === "unblocked" && !card.blocked) ||
      (kaitenCardFilter === "due" && !!card.due) ||
      (kaitenCardFilter === "no-due" && !card.due) ||
      (kaitenCardFilter === "urgent" && !!card.priority)) &&
    (page !== "kaiten" || (showHiddenKaitenCards ? hiddenKaitenCardIds.includes(card.id) : !hiddenKaitenCardIds.includes(card.id))) &&
    (!extension || matchesCard(card))
  ) : [];
  const kaitenFilterBoards = boards.filter((board) => orderedTasks.some((card) => card.boardId === board.id));
  const kaitenFilterColumns = kaitenFilterBoards
    .filter((board) => kaitenBoardFilter === "all" || String(board.id) === kaitenBoardFilter)
    .flatMap((board) => board.columns);
  function setKaitenCardHidden(cardId: number, hidden: boolean) {
    const next = hidden
      ? [...new Set([...hiddenKaitenCardIds, cardId])]
      : hiddenKaitenCardIds.filter((id) => id !== cardId);
    setHiddenKaitenCardIds(next);
    localStorage.setItem("hiddenKaitenCards:" + id, JSON.stringify(next));
  }
  const taskDataNeedsSync = !!a && !a.demo && !!a.kaiten && taskCounts.needsSync;
  // The Kaiten page refreshes active cards directly from the API. Once that
  // snapshot is available, use it for the task badges too so the count does
  // not include older cards left in the local board cache.
  const displayedMineCount = a && kaitenTasks?.accountId === a.id
    ? kaitenTasks.cards.filter((card) => kaiten.isMyTask(a, card)).length
    : taskCounts.mine;
  const taskLink = (card: Card) => {
    const url = a && kaiten.cardUrl(a, card, boards.find((board) => board.id === card.boardId));
    return (
      url && (
        <a className="task-link" href={url} target="_blank" rel="noopener noreferrer" onClick={desktop ? (event) => {
          event.preventDefault();
          void openExternal(url).catch(() => setStatus("Не удалось открыть карточку Kaiten в браузере"));
        } : undefined}>
          Открыть в Kaiten <ExternalLink size={12} />
        </a>
      )
    );
  };
  const activePlannerTasks = plannerTasks.filter((task) => {
    if (task.state !== "created" || !task.createdCardId) return true;
    return !cards.find((card) => card.id === task.createdCardId)?.done;
  });
  const plannerSidebarCount = activePlannerTasks.filter((task) => !task.completedAt).length;
  const todayKey = localDayKey(new Date());
  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);
  const todayEnd = new Date(todayStart);
  todayEnd.setDate(todayEnd.getDate() + 1);
  const todayCompletedPlanner = plannerTasks.filter((task) =>
    !!task.completedAt && task.completedAt >= todayStart.getTime() && task.completedAt < todayEnd.getTime(),
  );
  const todayCompletedKaiten = kaitenCompletions.filter((item) =>
    item.completedAt >= todayStart.getTime() && item.completedAt < todayEnd.getTime(),
  );
  const taskKaitenId = (task: PlannerTask) => task.createdCardId ?? task.kaitenCardId;
  const todayRemainingPlanner = activePlannerTasks.filter((task) =>
    !task.completedAt && task.due === todayKey && !taskKaitenId(task),
  );
  const todayRemainingKaiten = cards.filter((card) =>
    !card.done && card.due === todayKey && !plannerTasks.some((task) => !!task.completedAt && taskKaitenId(task) === card.id),
  );
  const overduePlanner = activePlannerTasks.filter((task) =>
    !task.completedAt && !!task.due && task.due < todayKey && !taskKaitenId(task),
  );
  const overdueKaiten = cards.filter((card) =>
    !card.done && !!card.due && card.due < todayKey && !plannerTasks.some((task) => !!task.completedAt && taskKaitenId(task) === card.id),
  );
  const unscheduledPlanner = activePlannerTasks.filter((task) => !task.completedAt && !task.due && !taskKaitenId(task));
  const reportRows = [
    ...todayCompletedPlanner.map((task) => ({ title: task.title, source: taskKaitenId(task) ? "Kaiten" : "Планировщик" })),
    ...todayCompletedKaiten.filter((item) => !todayCompletedPlanner.some((task) => taskKaitenId(task) === item.cardId)).map((item) => ({ title: item.title, source: "Kaiten" })),
  ];
  const remainingRows = [
    ...todayRemainingPlanner.map((task) => ({ title: task.title, source: "Планировщик" })),
    ...todayRemainingKaiten.map((card) => ({ title: card.title, source: "Kaiten" })),
  ];
  const overdueRows = [
    ...overduePlanner.map((task) => ({ title: task.title, source: "Планировщик" })),
    ...overdueKaiten.map((card) => ({ title: card.title, source: "Kaiten" })),
  ];
  const unscheduledRows = unscheduledPlanner.map((task) => ({ title: task.title, source: "Планировщик" }));
  const todayCommitments = messages.filter((message) =>
    message.own &&
    message.category.includes("commitments") &&
    localDayKey(new Date(message.time)) === todayKey,
  );
  const commitmentRow = (message: Message) => ({
    title: `${message.chatName}: ${message.text}`,
    source: "Обещание",
  });
  const completedCommitments = todayCommitments.filter((message) => message.resolved).map(commitmentRow);
  const blockedCommitments = todayCommitments.filter((message) => !message.resolved && message.commitmentBlocked).map(commitmentRow);
  const openCommitments = todayCommitments.filter((message) => !message.resolved && !message.commitmentBlocked).map(commitmentRow);
  const reportSection = (title: string, rows: { title: string; source: string }[]) => (
    <div className="planner-report-section" key={title}>
      <h3>{title} <span>{rows.length}</span></h3>
      {rows.length ? <ul>{rows.map((row, index) => <li key={row.source + row.title + index}><strong>{row.title}</strong><small>{row.source}</small></li>)}</ul> : <p className="muted">Нет задач</p>}
    </div>
  );
  const count = (p: string) => {
    if (p === "meetings") return messageCounts.$meeting || 0;
    if (p === "overdue") return taskCounts.overdue;
    if (p === "kaiten" || p === "tasks") return displayedMineCount;
    if (p === "planner")
      return plannerSidebarCount;
    if (p === "notifications") return notices.filter((n) => !n.read).length;
    return messageCounts[p] || 0;
  };
  const meetingCategories = ["assignments", "questions", "commitments"];
  const meetingItems = messages.filter((message) =>
    message.category.some((category) => meetingCategories.includes(category)) &&
    (meetingStatus === "resolved" ? message.resolved : !message.resolved) &&
    (meetingCategory === "all" || message.category.includes(meetingCategory as Message["category"][number])),
  );
  const meetingDays = [...new Set(meetingItems
    .filter((message) => meetingChat === "all" || message.chatId === meetingChat)
    .map((message) => localDayKey(new Date(message.time))))].sort().reverse();
  const selectedMeetingDay = meetingDay === "latest" || !meetingDays.includes(meetingDay) ? meetingDays[0] : meetingDay;
  const filtered = messages
    .filter(
      (m) =>
        (page === "home"
          ? !!a && !m.own && hasDirectMention(m.text, a.profile)
          : page === "messages"
            ? (!!chatFilter || (extension && !!search)) || (!!a && !m.own && hasDirectMention(m.text, a.profile))
            : page === "meetings"
              ? meetingCategories.some((category) => m.category.includes(category as Message["category"][number])) &&
                (meetingStatus === "resolved" ? m.resolved : !m.resolved) &&
                (meetingCategory === "all" || m.category.includes(meetingCategory as Message["category"][number])) &&
                (meetingChat === "all" || m.chatId === meetingChat) &&
                (!selectedMeetingDay || localDayKey(new Date(m.time)) === selectedMeetingDay)
              : m.category.includes(page as never) && !m.resolved) &&
        (!extension || !chatFilter || m.chatId === chatFilter) &&
        (!unreadOnly || page !== "messages" || m.unread) &&
        (!search ||
          [m.text, m.author, m.chatName]
            .join(" ")
            .toLowerCase()
            .includes(search.toLowerCase())),
    )
    .sort((a, b) => b.time - a.time);
  async function connectYandex(token: string, granted = false, expires = 0) {
    if (!a) return;
    if (!granted) await grant(yandex.origin);
    const list = await yandex.chats(a, token, a.includePrivateChats);
    await setSecret(a.id, "yandex", token, expires);
    setOnlineChats(list);
    await db.cursors.delete(a.id + ":Телемост");
    await save({
      yandex: true,
      chatIds: list.map((chat) => chat.id),
      ...(setupRequired ? { setupCompleted: false } : {}),
    });
    if (a.kaiten) void loadOnlineData({ ...a, yandex: true, chatIds: list.map((chat) => chat.id) });
  }
  async function connectKaiten(url: string, token: string) {
    if (!a) return;
    await grant(url);
    const setting = { ...a, kaiten: url };
    const user = await kaiten.currentUser(setting, token);
    const list = await kaiten.boards(setting, token);
    await setSecret(a.id, "kaiten", token);
    setOnlineBoards(list);
    await db.cursors.delete(a.id + ":Kaiten");
    await save({
      kaiten: url,
      ...(setupRequired ? { setupCompleted: false } : {}),
      profile: { ...a.profile, kaitenId: String(user.id) },
    });
    void loadOnlineData({ ...a, kaiten: url, profile: { ...a.profile, kaitenId: String(user.id) } });
  }
  async function savePlannerTask(event: React.FormEvent) {
    event.preventDefault();
    if (!a || !plannerTitle.trim()) return;
    const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    const createInKaiten = submitter?.value === "kaiten";
    const existing = plannerEditingKey ? plannerTasks.find((item) => item.key === plannerEditingKey) : undefined;
    const reminderAt = plannerReminder ? new Date(plannerReminder).getTime() : undefined;
    const task: PlannerTask = {
      key: existing?.key || a.id + ":" + crypto.randomUUID(),
      accountId: a.id,
      id: existing?.id || crypto.randomUUID(),
      title: plannerTitle.trim(),
      description: plannerDescription.trim(),
      ...(existing?.sourceMessageKey ? { sourceMessageKey: existing.sourceMessageKey } : {}),
      due: plannerDue,
      ...(reminderAt ? { remindAt: reminderAt } : {}),
      ...(existing && existing.remindAt === reminderAt && existing.remindedAt
        ? { remindedAt: existing.remindedAt }
        : {}),
      ...(existing?.completedAt ? { completedAt: existing.completedAt } : {}),
      boardId: plannerBoardId,
      columnId: plannerColumnId,
      state: existing?.state || "draft",
      updatedAt: Date.now(),
    };
    if (createInKaiten && (!task.boardId || !task.columnId)) throw Error("Выберите доску и колонку перед созданием задачи в Kaiten");
    const kaitenCardId = existing?.createdCardId ?? existing?.kaitenCardId;
    if (existing && existing.columnId !== task.columnId && kaitenCardId && existing.state === "created") {
      if (!a.kaiten || a.demo) throw Error("Kaiten не подключён");
      const token = await secret(a.id, "kaiten");
      if (!token) throw Error("Требуется авторизация Kaiten");
      const updatedCard = await kaiten.updateCard(a, token, kaitenCardId, { column_id: task.columnId });
      setOnlineCards((current) => [...current.filter((card) => card.id !== updatedCard.id), updatedCard]);
    }
    if (existing) await db.plannerTasks.put(task);
    else await db.plannerTasks.add(task);
    if (createInKaiten) await createPlannerTask(task);
    setPlannerTitle("");
    setPlannerDescription("");
    setPlannerDue("");
    setPlannerReminder("");
    setPlannerEditingKey("");
    setPlannerBoardSearch("");
  }
  async function addMessageToPlanner(message: Message) {
    if (!a) return;
    let task = plannerTasks.find((item) => item.sourceMessageKey === message.key);
    if (!task) {
      const id = crypto.randomUUID();
      task = {
        key: a.id + ":" + id,
        accountId: a.id,
        id,
        sourceMessageKey: message.key,
        title: message.text.slice(0, 160),
        description: `${message.reason} · ${message.chatName}\n\n${message.text}`,
        due: "",
        boardId: 0,
        columnId: 0,
        state: "draft",
        updatedAt: Date.now(),
      };
      await db.plannerTasks.add(task);
    }
    setPlannerEditingKey(task.key);
    setPlannerTitle(task.title);
    setPlannerDescription(task.description);
    setPlannerDue(task.due);
    setPlannerReminder(task.remindAt ? localDateTimeValue(task.remindAt) : "");
    setPlannerBoardId(task.boardId);
    setPlannerColumnId(task.columnId);
    setPlannerBoardSearch(boards.find((board) => board.id === task.boardId)?.name || "");
    setPlannerView("all");
    setPage("planner");
  }
  async function openMessageSource(messageKey: string) {
    const source = await db.messages.get(messageKey);
    if (!source) return;
    setFocusedMessageKey(source.key);
    setPage("messages");
    setChatFilter(source.chatId);
    setSearch("");
    setUnreadOnly(false);
  }
  async function addKaitenTaskToPlanner(card: Card) {
    if (!a) return;
    const existing = plannerTasks.find((task) => task.kaitenCardId === card.id);
    if (existing) {
      setPage("planner");
      setPlannerView("all");
      return;
    }
    const dueDate = card.due ? new Date(card.due) : undefined;
    const task: PlannerTask = {
      key: a.id + ":" + crypto.randomUUID(),
      accountId: a.id,
      id: crypto.randomUUID(),
      kaitenCardId: card.id,
      title: card.title,
      description: card.description || "",
      due: dueDate && !Number.isNaN(dueDate.getTime()) ? localDayKey(dueDate) : "",
      boardId: card.boardId,
      columnId: 0,
      state: "draft",
      updatedAt: Date.now(),
    };
    await db.plannerTasks.add(task);
    setPage("planner");
    setPlannerView("all");
  }
  function editPlannerTask(task: PlannerTask) {
    setPlannerEditingKey(task.key);
    setPlannerTitle(task.title);
    setPlannerDescription(task.description);
    setPlannerDue(task.due);
    setPlannerReminder(task.remindAt ? localDateTimeValue(task.remindAt) : "");
    setPlannerBoardId(task.boardId);
    setPlannerColumnId(task.columnId);
    setPlannerBoardSearch(boards.find((board) => board.id === task.boardId)?.name || "");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
  function clearPlannerForm() {
    setPlannerEditingKey("");
    setPlannerTitle("");
    setPlannerDescription("");
    setPlannerDue("");
    setPlannerReminder("");
    setPlannerBoardId(0);
    setPlannerColumnId(0);
    setPlannerBoardSearch("");
  }
  async function setPlannerCompleted(task: PlannerTask, completed: boolean) {
    await db.plannerTasks.update(task.key, { completedAt: completed ? Date.now() : undefined, updatedAt: Date.now() });
  }
  async function copyDailyReport() {
    const date = new Date().toLocaleDateString("ru-RU", { day: "numeric", month: "long", year: "numeric" });
    const sectionText = (title: string, rows: { title: string; source: string }[]) =>
      `${title} (${rows.length})\n${rows.length ? rows.map((row) => `- [${row.source}] ${row.title}`).join("\n") : "- Нет задач"}`;
    const text = [
      `Сводка за ${date}`,
      sectionText("Выполнено сегодня", reportRows),
      sectionText("Обещания выполнены", completedCommitments),
      sectionText("Обещания не подтверждены", openCommitments),
      sectionText("Обещания зависли", blockedCommitments),
      sectionText("Осталось на сегодня", remainingRows),
      sectionText("Просрочено", overdueRows),
      sectionText("Без срока", unscheduledRows),
    ].join("\n\n");
    try {
      await navigator.clipboard.writeText(text);
      setStatus("Сводка дня скопирована");
    } catch {
      setStatus("Не удалось скопировать сводку. Проверьте разрешение на буфер обмена.");
    }
  }
  async function movePlannerTask(task: PlannerTask, due: string) {
    await db.plannerTasks.update(task.key, { due, updatedAt: Date.now() });
    if (due) {
      setPlannerSelectedDay(due);
      setPlannerMonth(new Date(due + "T12:00:00"));
      setPlannerView("day");
    }
  }
  async function deletePlannerTask(task: PlannerTask) {
    const message = task.state === "creating"
      ? "Результат запроса в Kaiten не подтверждён. Удалите запись только после проверки доски, чтобы избежать повторной карточки. Удалить запись?"
      : task.state === "created"
        ? "Удалить задачу из планировщика? Карточка, уже созданная в Kaiten, останется там."
        : "Удалить задачу из планировщика?";
    if (await confirmAction(message)) await db.plannerTasks.delete(task.key);
    if (plannerEditingKey === task.key) setPlannerEditingKey("");
  }
  async function createPlannerTask(task: PlannerTask) {
    if (!task.boardId || !task.columnId) throw Error("Выберите доску и колонку перед импортом");
    if (!a || a.demo || !a.kaiten) throw Error("Подключите Kaiten, чтобы создавать карточки");
    const token = await secret(a.id, "kaiten");
    if (!token) throw Error("Требуется авторизация Kaiten");
    await db.plannerTasks.update(task.key, { state: "creating", error: "", updatedAt: Date.now() });
    let createdCardId: number | undefined;
    try {
      const card = await kaiten.createPlannerCard(a, token, task, boards.find((board) => board.id === task.boardId));
      createdCardId = card.id;
      await db.plannerTasks.update(task.key, { state: "created", createdCardId: card.id, error: "", updatedAt: Date.now() });
      const title = `№${card.id} — ${task.title.trim()}`;
      const renamedCard = await kaiten.updateCard(a, token, card.id, { title });
      await db.plannerTasks.update(task.key, { title, error: "", updatedAt: Date.now() });
      const finalCard = { ...renamedCard, spaceId: card.spaceId };
      setOnlineCards((current) => [...current.filter((item) => item.id !== finalCard.id), finalCard]);
    } catch (error) {
      await db.plannerTasks.update(task.key, {
        state: createdCardId ? "created" : "error",
        ...(createdCardId ? { createdCardId } : {}),
        error: error instanceof Error ? error.message : "Не удалось создать карточку",
        updatedAt: Date.now(),
      });
      throw error;
    }
  }
  const sync = () => run(async () => {
    if (!a || a.demo) return;
    await loadOnlineData(a);
  });
  const setPrivateChats = (enabled: boolean) =>
    run(async () => {
      if (!a) return;
      await save({ includePrivateChats: enabled });
      if (!a.yandex || !installed) return;
      await loadOnlineData({ ...a, includePrivateChats: enabled });
    });
  function startDraft(m: Message) {
    setDraft(m);
    setTitle(m.text.slice(0, 100));
    setDue("");
    setResponsible("");
    setUrgent(false);
    setBoardId(boards[0]?.id || 0);
    setColumnId(boards[0]?.columns[0]?.id || 0);
  }
  const messageList = (list: Message[], tiles = false) => (
    <div className={"message-list" + (tiles ? " message-grid" : "")}>
      {list.length ? (
        list.map((m) => (
          <article id={"message-" + m.key} className={"message" + (tiles ? " message-tile" : "") + (focusedMessageKey === m.key ? " message-focused" : "")} key={m.key}>
            <div className="avatar">{m.author.slice(0, 2).toUpperCase()}</div>
            <div className="message-body">
              <div className="message-meta">
                <strong>{m.author}</strong>
                <span>· {m.chatName}</span>
                {m.unread && <span className="tag">Новое</span>}
                <time>{fmt(m.time)}</time>
              </div>
              <p>{m.text}</p>
              <div className="tags">
                {m.category.map((x) => (
                  <span className={"tag " + x} key={x}>
                    {labels[x]}
                  </span>
                ))}
                <span className="muted">
                  {m.reason} · {Math.round(m.confidence * 100)}%
                </span>
              </div>
              <div className="message-actions">
                {a?.yandex && !m.own && (
                  <button
                    className="text-button"
                    onClick={() => {
                      setReplyToKey(replyToKey === m.key ? "" : m.key);
                      setReplyDraft("");
                    }}
                  >
                    {replyToKey === m.key ? "Закрыть ответ" : "Ответить"}
                  </button>
                )}
                {page === "meetings" && (() => {
                  const linked = messageLinks.find((link) => link.key === m.key && link.state === "created");
                  const linkedCard = linked && cards.find((card) => card.id === linked.cardId);
                  // Telemost chat IDs contain slashes and must stay a single URL segment.
                  const chatPath = encodeURIComponent(m.chatId);
                  const telemostUrl = `https://telemost.yandex.ru/chats/${chatPath}?message_id=${encodeURIComponent(m.id)}`;
                  return <>
                    {m.category.includes("assignments") && <button type="button" className="message-jump" onClick={() => void openExternal(telemostUrl)}>Открыть сообщение в Телемосте</button>}
                    {linkedCard && <span className="meeting-linked-card">Связано с Kaiten: {taskLink(linkedCard)}</span>}
                  </>;
                })()}
                {m.category.includes("questions") && !m.resolved && (
                  <button
                    className="message-jump"
                    onClick={() => {
                      const chatPath = encodeURIComponent(m.chatId);
                      void openExternal(`https://telemost.yandex.ru/chats/${chatPath}?message_id=${encodeURIComponent(m.id)}`);
                    }}
                  >
                    Перейти к сообщению
                  </button>
                )}
                {extension && <button className="text-button" onClick={() => {
                  navigate("messages");
                  setChatFilter(m.chatId);
                  setUnreadOnly(false);
                }}>Сообщения чата</button>}
                <button
                  className="text-button"
                  onClick={() => {
                    const resolved = !m.resolved;
                    const commitmentBlocked = resolved ? false : m.commitmentBlocked;
                    void db.messages.put({ ...m, resolved, commitmentBlocked });
                    setOnlineMessages((current) => current.map((item) => item.key === m.key ? { ...item, resolved, commitmentBlocked } : item));
                  }}
                >
                  {m.resolved ? "Вернуть в работу" : "Отметить решённым"}
                </button>
                {m.category.includes("commitments") && !m.resolved && (
                  <button
                    className="text-button"
                    onClick={() => {
                      const commitmentBlocked = !m.commitmentBlocked;
                      void db.messages.put({ ...m, commitmentBlocked });
                      setOnlineMessages((current) => current.map((item) => item.key === m.key ? { ...item, commitmentBlocked } : item));
                    }}
                  >
                    {m.commitmentBlocked ? "Снять отметку «зависло»" : "Отметить как зависшее"}
                  </button>
                )}
                {(extension || m.category.includes("assignments")) && (
                  <button className="text-button" onClick={() => startDraft(m)}>
                    Создать карточку
                  </button>
                )}
                {(m.category.includes("assignments") || m.category.includes("commitments")) && (() => {
                  const linkedTask = plannerTasks.find((task) => task.sourceMessageKey === m.key);
                  return <button className="text-button" onClick={() => void run(() => addMessageToPlanner(m))}>
                    {linkedTask ? "Открыть в планировщике" : "Добавить в план"}
                  </button>;
                })()}
                {a && a.ai.provider !== "local" && a.ai.consent && (
                  <button
                    className="text-button"
                    disabled={busy}
                    onClick={() =>
                      run(async () => {
                        const result = await answer(
                          a,
                          "Классифицируй одно сообщение. Верни только JSON с category (массив значений mentions, questions, assignments, commitments, incidents, messages), confidence (число 0–1) и reason (обоснование). Определи является ли оно обращением к текущему пользователю.",
                          [m],
                          [],
                        );
                        const parsed = JSON.parse(
                          result
                            .replace(/^\s*```(?:json)?\s*/, "")
                            .replace(/\s*```\s*$/, ""),
                        );
                        if (
                          !Array.isArray(parsed.category) ||
                          !parsed.category.length ||
                          parsed.category.some(
                            (c: unknown) =>
                              typeof c !== "string" || !(c in labels),
                          ) ||
                          typeof parsed.confidence !== "number" ||
                          parsed.confidence < 0 ||
                          parsed.confidence > 1 ||
                          typeof parsed.reason !== "string"
                        )
                          throw Error("Некорректный ответ ИИ");
                        setOnlineMessages((current) => current.map((item) => item.key === m.key ? {
                          ...item,
                          category: parsed.category,
                          confidence: parsed.confidence,
                          reason: "ИИ: " + parsed.reason.slice(0, 200),
                        } : item));
                      })
                    }
                  >
                    Уточнить с ИИ
                  </button>
                )}
              </div>
              {replyToKey === m.key && (
                <div className="reply-composer">
                  <label htmlFor={`reply-${m.key}`}>Ответ в чате «{m.chatName}»</label>
                  <textarea
                    id={`reply-${m.key}`}
                    value={replyDraft}
                    onChange={(event) => setReplyDraft(event.target.value)}
                    placeholder="Напишите ответ или подготовьте черновик с ИИ"
                    rows={4}
                  />
                  <div className="message-actions">
                    {a && a.ai.provider !== "local" && a.ai.consent && (
                      <button
                        className="text-button"
                        disabled={busy}
                        onClick={() => run(async () => {
                          const draft = await answer(
                            a,
                            "Подготовь краткий, вежливый ответ на сообщение. Верни только текст ответа без пояснений.",
                            [m],
                            [],
                          );
                          setReplyDraft(draft);
                        })}
                      >
                        Подготовить ИИ-черновик
                      </button>
                    )}
                    <button
                      className="text-button"
                      disabled={!replyDraft.trim()}
                      onClick={() => run(async () => {
                        await navigator.clipboard.writeText(replyDraft.trim());
                        setStatus("Ответ скопирован. Откройте чат и отправьте его в Телемосте.");
                      })}
                    >
                      Скопировать ответ
                    </button>
                    <button
                      className="primary"
                      onClick={() => run(async () => {
                        if (replyDraft.trim()) {
                          await navigator.clipboard.writeText(replyDraft.trim());
                        }
                        const chatPath = encodeURIComponent(m.chatId);
                        await openExternal(`https://telemost.yandex.ru/chats/${chatPath}`);
                        setStatus(replyDraft.trim()
                          ? "Ответ скопирован. В чате Телемоста нажмите Ctrl+V и отправьте сообщение."
                          : "Открыл чат в Телемосте.");
                      })}
                    >
                      Открыть чат и скопировать ответ
                    </button>
                  </div>
                  <small>Телемост откроется в выбранном чате. Ответ будет скопирован: вставьте его сочетанием Ctrl+V и отправьте.</small>
                </div>
              )}
            </div>
          </article>
        ))
      ) : (
        <div className="empty">
          <Inbox size={32} />
          <h3>Здесь пока пусто</h3>
          <p>Подключите сервисы или измените поиск.</p>
        </div>
      )}
    </div>
  );
  const setup = a && (setupOpen || setupRequired) && (
    <div className={setupRequired ? "setup-screen" : "overlay"}>
      <section
        className="panel form dialog setup-dialog"
        aria-label="Подключение сервисов"
      >
        <div className="setup-progress">
          Подключение сервисов <span>{setupStep + 1} / 3</span>
        </div>
        <h2>
          {setupStep === 0
            ? "Яндекс Телемост"
            : setupStep === 1
              ? "Kaiten"
              : "Выбор рабочих пространств"}
        </h2>
        {setupStep === 0 && (
          <>
            <label className="check">
              <input
                type="checkbox"
                checked={!!a.includePrivateChats}
                disabled={busy || a.demo}
                onChange={(event) => setPrivateChats(event.target.checked)}
              />
              Включать личные чаты Телемоста
            </label>
            <YandexAuthorization
              key={id}
              accountId={id}
              disabled={a.demo || busy || !installed}
              onAuthorized={async (token, expires) => {
                await connectYandex(token, true, expires);
                setSetupStep(1);
              }}
            />
          </>
        )}
        {setupStep === 1 && (
          <>
            <p>
              Введите HTTPS-адрес организации Kaiten и персональный
              API-токен. Токен проверяется чтением текущего пользователя и
              досок.
            </p>
            <label>
              Адрес Kaiten
              <input
                placeholder="https://company.kaiten.ru"
                value={setupKaitenUrl}
                onChange={(e) => setSetupKaitenUrl(e.target.value)}
              />
            </label>
            <label>
              Персональный API-токен
              <input
                type="password"
                autoComplete="off"
                value={setupKaitenToken}
                onChange={(e) => setSetupKaitenToken(e.target.value)}
              />
            </label>
          </>
        )}
        {setupStep === 2 && (
          <>
            <p>
              Отметьте чаты Телемоста и доски Kaiten для мониторинга.
              Настроить выбор можно и позже в разделе «Интеграции».
            </p>
            {rememberAuthorizationControl}
            <h3>Чаты Телемоста</h3>
            {chats.map((c) => (
              <label className="check" key={c.key}>
                {c.name}
              </label>
            ))}
            <h3>Доски Kaiten</h3>
            <KaitenBoardPicker
              boards={boards}
              selectedBoardIds={a.boardIds}
              onChange={(boardIds) => save({ boardIds })}
            />
          </>
        )}
        {status && <p role="status">{status}</p>}
        <div className="suggestions">
          {!setupRequired && (
            <button onClick={() => setSetupOpen(false)}>Закрыть</button>
          )}
          {setupStep === 1 && (
            <button
              disabled={!setupKaitenUrl || !setupKaitenToken || busy}
              onClick={() =>
                run(async () => {
                  await connectKaiten(setupKaitenUrl, setupKaitenToken);
                  setSetupKaitenToken("");
                  setSetupStep(2);
                })
              }
            >
              Подключить Kaiten
            </button>
          )}
          {setupStep === 2 ? (
            <button
              className="primary"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  await save({ setupCompleted: true });
                  setSetupOpen(false);
                  setPage(extension && selection ? "assistant" : "home");
                })
              }
            >
              Готово
            </button>
          ) : !setupRequired && (
            <button
              className="primary"
              disabled={
                busy ||
                (setupStep === 0 && !a.yandex) ||
                (setupStep === 1 && !a.kaiten)
              }
              onClick={() => setSetupStep(Math.min(2, setupStep + 1))}
            >
              Далее
            </button>
          )}
        </div>
      </section>
    </div>
  );
  if (!loadedAccounts)
    return <div className="setup-screen" role="status">Загрузка…</div>;
  if (setupRequired) {
    if (setupInTab) return (
      <div className="setup-screen">
        <section className="panel form dialog">
          <h2>Подключение сервисов</h2>
          <p>Подтвердите доступ в открывшемся окне приложения.</p>
          <button className="primary" onClick={() => run(openSetupTab)}>
            Открыть авторизацию
          </button>
          {status && <p role="status">{status}</p>}
        </section>
      </div>
    );
    if (a) return setup;
    return (
      <div className="setup-screen">
        <section className="panel form dialog">
          <h2>Подключение сервисов</h2>
          <p>Авторизуйтесь в Яндекс Телемосте и Kaiten, чтобы начать работу.</p>
          <button
            className="primary"
            disabled={busy}
            onClick={() => run(async () => {
              const account = newAccount("Мой профиль");
              await db.accounts.add(account);
              switchAccount(account.id);
            })}
          >
            Подключить аккаунт
          </button>
          {status && <p role="status">{status}</p>}
        </section>
      </div>
    );
  }
  return (
    <div className={"app " + (mode !== "index" ? "compact" : "")}>
      <aside className={nav ? "sidebar expanded" : "sidebar"}>
        <div className="brand">
          <div className="logo">
            <Activity size={23} />
          </div>
          <div>
            AI Chat Manager<small>Рабочее пространство</small>
          </div>
        </div>
        <nav>
          {sections.map(([p, label, Icon]) => (
            <React.Fragment key={p}>
              {p === "home" && <div className="nav-caption">РАБОТА</div>}
              {p === "messages" && <div className="nav-caption">ИСТОЧНИКИ</div>}
              {p === "planner" && <div className="nav-caption">ПЛАНИРОВАНИЕ И ИНСТРУМЕНТЫ</div>}
              {p === "notifications" && <div className="nav-caption">СИСТЕМА</div>}
              <button
                className={"nav-item " + (page === p ? "selected" : "")}
                onClick={() => navigate(p)}
              >
                <Icon size={17} />
                <span>{label}</span>
                {count(p) > 0 && p !== "messages" && <b aria-label={`${count(p)} задач`}>{count(p)}</b>}
              </button>
            </React.Fragment>
          ))}
        </nav>
        <div className="sidebar-bottom">
          {(extension || desktop) && (
            <>
              {desktop && desktopUpdate.ready && (
                <button
                  className={`sidebar-update sidebar-bottom-update${desktopUpdate.working ? " is-working" : ""}`}
                  disabled={busy || desktopUpdate.working}
                  onClick={() => void desktopUpdate.install(true)}
                  title={`Установить версию ${desktopUpdate.version}`}
                  aria-label={desktopUpdate.working ? "Обновляем сейчас" : `Обновить до ${desktopUpdate.version}`}
                >
                  <Download size={13} />
                  <span className="sidebar-update-label">
                    {desktopUpdate.working ? "Обновляем сейчас…" : (
                      <>
                        <span className="update-label-default">Обновить до {desktopUpdate.version}</span>
                        <span className="update-label-hover">Обновляем сейчас</span>
                      </>
                    )}
                  </span>
                </button>
              )}
              {extension && updateRelease && (
                <button
                  className="sidebar-update sidebar-bottom-update"
                  onClick={() => void chrome.tabs.create({ url: updateRelease.url })}
                  title={`Скачать версию ${updateRelease.version}`}
                >
                  <Download size={13} /> Обновить до {updateRelease.version}
                </button>
              )}
              <button
                className="sidebar-version-check"
                disabled={desktop ? desktopUpdate.working || desktopUpdate.ready : updateBusy}
                onClick={() =>
                  desktop ? void desktopUpdate.checkUpdates() : void checkForUpdates()
                }
              >
                {desktop
                  ? desktopUpdate.working
                    ? "Проверяем…"
                    : "Проверить обновления"
                  : updateBusy
                    ? "Проверяем…"
                    : "Проверить обновления"}
              </button>
              <div className="sidebar-version">
                Версия {desktop ? desktopUpdate.version || "…" : chrome.runtime.getManifest().version}
              </div>
              {(desktop ? desktopUpdate.message : updateMessage) && (
                <div className="sidebar-update-message" role="status">
                  {desktop ? desktopUpdate.message : updateMessage}
                </div>
              )}
            </>
          )}
          <div className="sidebar-monitoring-status">
            <span className="green-dot" />
            {a?.enabled ? "Мониторинг включён" : "Мониторинг выключен"}
          </div>
        </div>
      </aside>
      <main>
        <header>
          <div className="header-left">
            <button
              className="icon mobile"
              aria-label="Меню"
              onClick={() => setNav(!nav)}
            >
              <Menu size={21} />
            </button>
            <span>Рабочее пространство</span>
            <span className="muted">/</span>
            <strong>{sections.find((s) => s[0] === page)?.[1]}</strong>
          </div>
          <div className="header-actions">
            {availableAccounts.length > 1 && (
              <select
                className="account-picker"
                aria-label="Аккаунт"
                value={a?.id || ""}
                onChange={(event) => switchAccount(event.target.value)}
              >
                {availableAccounts.map((account) => (
                  <option key={account.id} value={account.id}>
                    {account.demo ? "Демо-режим" : account.profile.name || account.name || "Профиль"}
                  </option>
                ))}
              </select>
            )}
            <button
              className="icon"
              title="Тема"
              onClick={() => setTheme(theme === "light" ? "dark" : "light")}
            >
              ◐
            </button>
            <button
              className="icon"
              title="Уведомления"
              onClick={() => navigate("notifications")}
            >
              <Bell size={19} />
            </button>
            {mode !== "index" && (
              <button
                className="icon"
                title="Открыть панель"
                onClick={() =>
                  extension
                    ? chrome.tabs.create({
                        url: chrome.runtime.getURL("index.html"),
                      })
                    : window.open("/index.html")
                }
              >
                <ExternalLink size={19} />
              </button>
            )}
            {mode === "popup" && extension && (
              <button
                className="icon"
                title="Боковая панель"
                onClick={() => {
                  if (chrome.sidePanel?.open && windowId !== undefined)
                    void chrome.sidePanel.open({ windowId }).catch(() =>
                      chrome.tabs.create({
                        url: chrome.runtime.getURL("index.html"),
                      }),
                    );
                  else
                    void chrome.tabs.create({
                      url: chrome.runtime.getURL("index.html"),
                    });
                }}
              >
                <PanelRight size={19} />
              </button>
            )}
          </div>
        </header>
        <div className="content">
          {!a ? (
            <div className="welcome">
              <div className="logo large">
                <Activity size={32} />
              </div>
              <h1>Ваш рабочий день под контролем</h1>
              <p>
                Объедините рабочие сообщения и задачи в одном личном
                пространстве.
              </p>
              <button
                className="primary"
                onClick={() =>
                  run(async () => {
                    const x = newAccount("Мой профиль");
                    await db.accounts.add(x);
                    switchAccount(x.id);
                    navigate("integrations");
                  })
                }
              >
                Подключить аккаунт
              </button>
              <button
                onClick={() => run(async () => switchAccount(await demo()))}
              >
                Открыть демо
              </button>
            </div>
          ) : (
            <>
              {a.demo && (
                <div className="demo-banner">
                  <Sparkles size={16} /> Демо-режим · данные для знакомства с
                  интерфейсом{" "}
                  <button onClick={() => navigate("settings")}>
                    Управление аккаунтами
                  </button>
                </div>
              )}
      <div className="page-title">
                <div>
                  <div className="eyebrow">
                    {new Date().toLocaleDateString("ru-RU", {
                      weekday: "long",
                      day: "numeric",
                      month: "long",
                    })}
                  </div>
                  <h1>
                    {page === "home"
                      ? a.profile.name
                        ? "Добрый день, " + a.profile.name
                        : "Главная"
                      : sections.find((s) => s[0] === page)?.[1]}
                  </h1>
                  <p>
                    {page === "home"
                      ? "Обзор ваших рабочих сообщений, задач и обращений."
                      : "Рабочие данные вашего профиля"}
                  </p>
                </div>
                <button className={`primary ${onlineProgress !== null ? "loading-progress" : ""}`} disabled={busy || onlineProgress !== null} onClick={sync}>
                  {onlineProgress !== null && <span>Синхронизация…</span>}
                  <RefreshCw size={16} /> Обновить
                </button>
              </div>
              {status && (
                <div role="status" className="status">
                  {status}
                </div>
              )}
              {desktop && desktopUpdate.ready && page !== "settings" && (
                <div role="status" className="status">
                  {desktopUpdate.message}{" "}
                  <button disabled={busy || desktopUpdate.working} onClick={() => void desktopUpdate.install(true)}>
                    Установить и перезапустить
                  </button>
                </div>
              )}
              {page === "home" && (
                <>
                  {extension && <div className="search">
                    <Search size={18} />
                    <input aria-label="Быстрый поиск" placeholder="Поиск по сообщениям и задачам" value={search} onChange={(e) => setSearch(e.target.value)} />
                  </div>}
                  <div className="metrics">
                    {[
                      ["mentions", "Упоминания", AtSign],
                      ["questions", "Без ответа", MessageCircle],
                      ["assignments", "Поручения", ClipboardList],
                      ["overdue", "Просрочено", Clock],
                    ].map(([p, label, Icon]) => {
                      const I = Icon as typeof AtSign;
                      return (
                        <button
                          key={String(p)}
                          className="metric"
                          onClick={() => navigate(String(p))}
                        >
                          <span className={"metric-icon " + p}>
                            <I size={20} />
                          </span>
                          <span>{String(label)}</span>
                          <strong>{count(String(p))}</strong>
                          <small>Открытые события</small>
                        </button>
                      );
                    })}
                  </div>
                  <div className="dashboard-grid">
                    <section className="panel">
                      <div className="panel-head">
                        <div>
                          <h2>Последние @-упоминания</h2>
                          <p>Сообщения с вашим @-логином</p>
                        </div>
                        <button
                          className="text-button"
                          onClick={() => navigate("messages")}
                        >
                          Мои @-упоминания →
                        </button>
                      </div>
                      {messageList(extension && search ? filtered : filtered.slice(0, 5))}
                    </section>
                    <section className="panel">
                      <div className="panel-head">
                        <div>
                          <h2>Мои задачи</h2>
                          <p>Карточки Kaiten</p>
                        </div>
                        <button
                          className="text-button"
                          onClick={() => navigate("kaiten")}
                        >
                          Все →
                        </button>
                      </div>
                      {(extension ? orderedTasks.filter(matchesCard).slice(0, search ? undefined : 5) : myTasks.slice(0, 5)).map((c) => (
                        <div className="task" key={c.key}>
                          <span
                            className={"task-dot " + (overdue(c) ? "red" : "")}
                          />
                          <div>
                            <strong>{c.title}</strong>
                            <small>
                              {c.due ? fmt(Date.parse(c.due)) : "Без срока"} ·{" "}
                              {c.blocked ? "Заблокировано" : "В работе"}
                            </small>
                            {taskLink(c)}
                          </div>
                        </div>
                      ))}
                      {!myTasks.length && (
                        <div className="empty">
                          {taskDataNeedsSync
                            ? "Обновите синхронизацию с Kaiten"
                            : "Нет назначенных вам задач"}
                        </div>
                      )}
                      <div className="panel-head">
                        <h2>Подключения</h2>
                      </div>
                      {["Телемост", "Kaiten"].map((s) => (
                        <div className="task" key={s}>
                          <span className="green-dot" />
                          <div>
                            <strong>{s}</strong>
                            <small>
                              {a.demo
                                ? "Демонстрационные данные"
                                : cursors.find((c) => c.service === s)?.error ||
                                  (cursors.find((c) => c.service === s)?.last
                                    ? "Синхронизировано"
                                    : "Ожидает подключения")}
                            </small>
                          </div>
                        </div>
                      ))}
                    </section>
                  </div>
                </>
              )}
              {page === "meetings" && (
                <section className="panel meeting-summary">
                  <div className="meeting-summary-heading">
                    <div>
                      <h2>Поручения и договорённости</h2>
                      <p>Выберите чат Телемоста и день, чтобы просмотреть найденные поручения, вопросы и обещания. Создание карточки Kaiten доступно отдельно для каждого сообщения.</p>
                    </div>
                    <span className="tasks-count">{filtered.length}</span>
                  </div>
                  <div className="meeting-summary-filters">
                    <div className="meeting-category-filter" role="group" aria-label="Состояние">
                      <button type="button" className={meetingStatus === "open" ? "selected" : ""} aria-pressed={meetingStatus === "open"} onClick={() => { setMeetingStatus("open"); setMeetingDay("latest"); }}>В работе</button>
                      <button type="button" className={meetingStatus === "resolved" ? "selected" : ""} aria-pressed={meetingStatus === "resolved"} onClick={() => { setMeetingStatus("resolved"); setMeetingDay("latest"); }}>Решено</button>
                    </div>
                    <div className="meeting-category-filter" role="group" aria-label="Тип договорённости">
                      <button type="button" className={meetingCategory === "all" ? "selected" : ""} aria-pressed={meetingCategory === "all"} onClick={() => { setMeetingCategory("all"); setMeetingDay("latest"); }}>Все</button>
                      {meetingCategories.map((category) => <button type="button" key={category} className={meetingCategory === category ? "selected" : ""} aria-pressed={meetingCategory === category} onClick={() => { setMeetingCategory(category); setMeetingDay("latest"); }}>{category === "questions" ? "Вопросы" : category === "assignments" ? "Поручения" : "Обещания"}</button>)}
                    </div>
                    <label>Чат Телемоста
                    <select value={meetingChat} onChange={(event) => { setMeetingChat(event.target.value); setMeetingDay("latest"); }}>
                        <option value="all">Все чаты</option>
                        {[...new Map(meetingItems.map((message) => [message.chatId, message.chatName])).entries()]
                          .sort((left, right) => left[1].localeCompare(right[1], "ru"))
                          .map(([chatId, chatName]) => <option value={chatId} key={chatId}>{chatName}</option>)}
                      </select>
                    </label>
                    <label>День
                      <select value={selectedMeetingDay || ""} onChange={(event) => setMeetingDay(event.target.value || "latest")}>
                        {!meetingDays.length && <option value="">Нет итогов</option>}
                        {meetingDays.map((day) => <option value={day} key={day}>{new Date(day + "T12:00:00").toLocaleDateString("ru-RU", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}</option>)}
                      </select>
                    </label>
                    <label className="meeting-search"><Search size={16} /><input aria-label="Поиск по итогам встречи" placeholder="Поиск по итогам" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
                  </div>
                  {filtered.length > 0 && <div className="meeting-summary-counts">
                    {meetingCategories.map((category) => <span className={"tag " + category} key={category}>{labels[category]}: {filtered.filter((message) => message.category.includes(category as Message["category"][number])).length}</span>)}
                  </div>}
                  {messageList(filtered)}
                </section>
              )}
              {[
                "messages",
                "mentions",
                "questions",
                "assignments",
                "commitments",
                "incidents",
              ].includes(page) && (
                <section className="panel">
                  <div className="panel-head">
                    <div className="search">
                      <Search size={18} />
                      <input
                        placeholder="Поиск по сообщениям"
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                      />
                    </div>
                    <span className="muted">{filtered.length} записей</span>
                    {["questions", "assignments", "commitments"].includes(page) && <div className="task-view-switch" role="group" aria-label="Вид записей"><button className={taskView === "tiles" ? "selected" : ""} aria-pressed={taskView === "tiles"} onClick={() => { setTaskView("tiles"); localStorage.setItem("taskView", "tiles"); }}><LayoutGrid size={15} /> Плитки</button><button className={taskView === "list" ? "selected" : ""} aria-pressed={taskView === "list"} onClick={() => { setTaskView("list"); localStorage.setItem("taskView", "list"); }}><Rows3 size={15} /> Список</button></div>}
                    {page === "messages" && (
                      <label className="check">
                        <input
                          type="checkbox"
                          checked={unreadOnly}
                          onChange={(e) => setUnreadOnly(e.target.checked)}
                        />{" "}
                        Непрочитанные
                      </label>
                    )}
                  </div>
                  {extension && chatFilter && <div className="suggestions">
                    <span>{chats.find((chat) => chat.id === chatFilter)?.name || messages.find((message) => message.chatId === chatFilter)?.chatName}</span>
                    <button onClick={() => setChatFilter("")}>Сбросить фильтр чата</button>
                  </div>}
                  {page === "messages" && !a.profile.login.trim() && (!extension || (!search && !chatFilter)) && (
                    <p className="muted">
                      Укажите свой логин в личном профиле, чтобы видеть
                      сообщения с @-упоминаниями.
                    </p>
                  )}
                  {messageList(filtered, ["questions", "assignments", "commitments"].includes(page) && taskView === "tiles")}
                  {messages.length >= messageLimit && messageLimit < accountMessageTotal && (
                    <button className="text-button" disabled={messageLoadProgress !== null} onClick={() => void loadAllMessages()}>
                      {messageLoadProgress === null ? "Загрузить ещё сообщения" : `Загрузка сообщений: ${messageLoadProgress}%`}
                    </button>
                  )}
                </section>
              )}
              {["tasks", "kaiten", "overdue"].includes(page) && (
                <section className="panel">
                  {taskDataNeedsSync && (
                    <p className="muted">Обновите синхронизацию с Kaiten для загрузки актуальных ответственных, участников и ссылок.</p>
                  )}
                  <div className="panel-head">
                    {page === "kaiten" && <div className="tasks-heading"><div><h2>Kaiten</h2><p>Ваши активные карточки со всех доступных пространств и досок</p></div><button type="button" className="text-button" disabled={busy || onlineProgress !== null} onClick={sync}><RefreshCw size={14} /> {onlineProgress === null ? "Обновить" : "Синхронизация…"}</button></div>}
                    {["tasks", "overdue"].includes(page) && <div className="tasks-heading"><div><h2>{page === "overdue" ? "Просроченные задачи" : "Мои задачи"} <span className="tasks-count">{page === "overdue" ? taskCounts.overdue : displayedMineCount}</span></h2><p>{page === "overdue" ? "Задачи, срок которых уже прошёл" : "Активные задачи, где вы ответственный или участник"}</p></div><div className="task-view-switch" role="group" aria-label="Вид задач"><button className={taskView === "tiles" ? "selected" : ""} aria-pressed={taskView === "tiles"} onClick={() => { setTaskView("tiles"); localStorage.setItem("taskView", "tiles"); }}><LayoutGrid size={15} /> Плитки</button><button className={taskView === "list" ? "selected" : ""} aria-pressed={taskView === "list"} onClick={() => { setTaskView("list"); localStorage.setItem("taskView", "list"); }}><Rows3 size={15} /> Список</button></div></div>}
                    {extension && <div className="search"><Search size={18} /><input placeholder="Поиск по задачам" value={search} onChange={(e) => setSearch(e.target.value)} /></div>}
                    <select aria-label="Роль в задаче" value={taskRole} onChange={(e) => setTaskRole(e.target.value as kaiten.TaskRole)}>
                      <option value="any">Ответственный или участник</option>
                      <option value="responsible">Ответственный</option>
                      <option value="participant">Участник</option>
                    </select>
                    {page === "kaiten" && <>
                      <select aria-label="Доска Kaiten" value={kaitenBoardFilter} onChange={(event) => { setKaitenBoardFilter(event.target.value); setKaitenColumnFilter("all"); }}>
                        <option value="all">Все доски</option>
                        {kaitenFilterBoards.map((board) => <option key={board.id} value={String(board.id)}>{board.name}</option>)}
                      </select>
                      <select aria-label="Колонка Kaiten" value={kaitenColumnFilter} onChange={(event) => setKaitenColumnFilter(event.target.value)}>
                        <option value="all">Все колонки</option>
                        {kaitenFilterColumns.map((column, index) => <option key={`${column.id}-${index}`} value={String(column.id)}>{column.name}</option>)}
                      </select>
                      <select aria-label="Параметры карточки Kaiten" value={kaitenCardFilter} onChange={(event) => setKaitenCardFilter(event.target.value)}>
                        <option value="all">Все карточки</option>
                        <option value="blocked">Заблокированные</option>
                        <option value="unblocked">Не заблокированные</option>
                        <option value="due">Со сроком</option>
                        <option value="no-due">Без срока</option>
                        <option value="urgent">С высоким приоритетом</option>
                      </select>
                      {hiddenKaitenCardIds.length > 0 && <button type="button" className={showHiddenKaitenCards ? "selected" : "text-button"} onClick={() => setShowHiddenKaitenCards((shown) => !shown)}>
                        {showHiddenKaitenCards ? "Скрытые задачи" : `Показать скрытые (${hiddenKaitenCardIds.length})`}
                      </button>}
                    </>}
                  </div>
                  {visibleTasks.length === 0 && <div className="empty">Нет задач по выбранному фильтру</div>}
                  <div className={["tasks", "overdue"].includes(page) && taskView === "tiles" ? "tasks-grid" : "tasks-list"}>
                  {visibleTasks.map((c) => (
                      <div className={"task " + (["tasks", "overdue"].includes(page) && taskView === "tiles" ? "task-tile" : "")} key={c.key}>
                        <span
                          className={"task-dot " + (overdue(c) ? "red" : "")}
                        />
                        <div>
                          <strong>{c.title}</strong>
                          <small>
                            #{c.id} ·{" "}
                            {c.due ? fmt(Date.parse(c.due)) : "Без срока"} ·{" "}
                            {c.blocked ? "Заблокировано" : "В работе"}
                          </small>
                          {taskLink(c)}
                        </div>
                        {page === "kaiten" && (
                          <>
                            {showHiddenKaitenCards ? <button type="button" onClick={() => setKaitenCardHidden(c.id, false)}>Вернуть</button> : <>
                              <button
                                className={plannerTasks.some((task) => task.kaitenCardId === c.id) ? "" : "primary"}
                                disabled={busy}
                                onClick={() => void run(() => addKaitenTaskToPlanner(c))}
                              >
                                {plannerTasks.some((task) => task.kaitenCardId === c.id) ? "В плане" : "Добавить в план"}
                              </button>
                              <button type="button" onClick={() => setKaitenCardHidden(c.id, true)}>Скрыть</button>
                            </>}
                          </>
                        )}
                        <button
                          onClick={() => {
                            setEdit(c);
                            setTitle(c.title);
                            setDue(c.due.slice(0, 10));
                            setColumnId(c.columnId);
                            setResponsible(c.responsibleId ? String(c.responsibleId) : "");
                            setUrgent(!!c.priority);
                            setCardComments([]);
                            setComment("");
                          }}
                        >
                          Изменить
                        </button>
                      </div>
                    ))}
                  </div>
                  {page !== "kaiten" && cards.length >= cardLimit && (
                    <button className="text-button" onClick={() => setCardLimit((limit) => limit + 100)}>
                      Загрузить ещё задачи
                    </button>
                  )}
                </section>
              )}
              {page === "planner" && (
                <section className="planner-layout">
                  <form className="panel form planner-form" onSubmit={(event) => void run(() => savePlannerTask(event))}>
                    <h2>{plannerEditingKey ? `Изменить: ${plannerTitle || "задача"}` : "Новая задача"}</h2>
                    {plannerEditingKey && plannerTasks.find((task) => task.key === plannerEditingKey)?.state === "created" && <p className="muted">При смене колонки статус карточки Kaiten тоже обновится.</p>}
                    {!a.kaiten && <p className="muted">Задача сохранится в планировщике. Для создания в Kaiten подключите интеграцию и выберите доску с колонкой.</p>}
                    <label>Название<input required maxLength={1024} value={plannerTitle} onChange={(event) => setPlannerTitle(event.target.value)} placeholder="Например, подготовить еженедельный отчёт" /></label>
                    <label>Описание<textarea rows={4} maxLength={32768} value={plannerDescription} onChange={(event) => setPlannerDescription(event.target.value)} placeholder="Контекст и ожидаемый результат" /></label>
                    <div className="planner-fields">
                      <label>Доска для импорта<input value={plannerBoardSearch} onChange={(event) => {
                        const value = event.target.value;
                        setPlannerBoardSearch(value);
                        const match = boards.find((board) => board.name.toLocaleLowerCase() === value.trim().toLocaleLowerCase());
                        setPlannerBoardId(match?.id || 0);
                        setPlannerColumnId(match?.columns[0]?.id || 0);
                      }} list="planner-boards" placeholder="Найти доску (необязательно)" /><datalist id="planner-boards">{plannerBoardSearch.trim() ? boards.filter((board) => board.name.toLocaleLowerCase().includes(plannerBoardSearch.trim().toLocaleLowerCase())).map((board) => <option key={board.id} value={board.name} />) : null}</datalist></label>
                      <label>Колонка<select value={plannerColumnId || ""} onChange={(event) => setPlannerColumnId(Number(event.target.value))}><option value="">Выберите колонку</option>{boards.find((board) => board.id === plannerBoardId)?.columns.map((column) => <option key={column.id} value={column.id}>{column.name}</option>)}</select></label>
                      <label>Срок<input type="date" value={plannerDue} onChange={(event) => setPlannerDue(event.target.value)} /></label>
                      <label>Напомнить<input type="datetime-local" value={plannerReminder} onChange={(event) => setPlannerReminder(event.target.value)} /></label>
                    </div>
                    <div className="planner-form-actions">
                      <button className="primary" type="submit" value="local" disabled={busy || !plannerTitle.trim()}><Plus size={16} /> {plannerEditingKey ? "Сохранить изменения" : "Только локально"}</button>
                      {!plannerEditingKey && <button className="planner-kaiten-submit" type="submit" value="kaiten" disabled={busy || !plannerTitle.trim() || !a.kaiten || a.demo || !plannerBoardId || !plannerColumnId || !boards.some((board) => board.id === plannerBoardId)}><Plus size={16} /> Локально + Kaiten</button>}
                      {plannerEditingKey && <button type="button" onClick={clearPlannerForm}>Отмена</button>}
                    </div>
                  </form>
                  <section className="panel planner-calendar">
                    <div className="panel-head">
                      <div><h2>{plannerMonth.toLocaleDateString("ru-RU", { month: "long", year: "numeric" })}</h2><p>Даты дедлайнов задач</p></div>
                      <div className="planner-month-actions">
                        <button aria-label="Предыдущий месяц" onClick={() => { const month = new Date(plannerMonth.getFullYear(), plannerMonth.getMonth() - 1, 1); setPlannerMonth(month); setPlannerSelectedDay(localDayKey(month)); }}><ChevronLeft size={16} /></button>
                        <button aria-label="Следующий месяц" onClick={() => { const month = new Date(plannerMonth.getFullYear(), plannerMonth.getMonth() + 1, 1); setPlannerMonth(month); setPlannerSelectedDay(localDayKey(month)); }}><ChevronRight size={16} /></button>
                      </div>
                    </div>
                    <div className="planner-calendar-grid planner-weekdays">{"Пн Вт Ср Чт Пт Сб Вс".split(" ").map((day) => <span key={day}>{day}</span>)}</div>
                    <div className="planner-calendar-grid">
                      {plannerCalendarCells.map((date, index) => {
                        if (!date) return <span className="planner-calendar-empty" key={"empty-" + index} />;
                        const key = localDayKey(date);
                        const count = activePlannerTasks.filter((task) => task.due === key).length;
                        return <button key={key} className={"planner-day " + (plannerSelectedDay === key ? "selected" : "") + (count ? " has-tasks" : "")} onClick={() => setPlannerSelectedDay(key)} aria-label={`${date.toLocaleDateString("ru-RU")}, задач: ${count}`}>
                          <span>{date.getDate()}</span>{count > 0 && <small>{count}</small>}
                        </button>;
                      })}
                    </div>
                  </section>
                  <section className="panel planner-report">
                    <div className="panel-head">
                      <div><h2>Сводка дня</h2><p>{new Date().toLocaleDateString("ru-RU", { weekday: "long", day: "numeric", month: "long" })} · Планировщик и Kaiten</p></div>
                      <button className="primary" onClick={() => void copyDailyReport()}><ClipboardList size={15} /> Скопировать</button>
                    </div>
                    <div className="planner-report-grid">
                      {reportSection("Выполнено сегодня", reportRows)}
                      {reportSection("Обещания выполнены", completedCommitments)}
                      {reportSection("Обещания не подтверждены", openCommitments)}
                      {reportSection("Обещания зависли", blockedCommitments)}
                      {reportSection("Осталось на сегодня", remainingRows)}
                      {reportSection("Просрочено", overdueRows)}
                      {reportSection("Без срока", unscheduledRows)}
                    </div>
                    <div className="planner-report-settings">
                      <label className="check"><input type="checkbox" checked={!!plannerReportSettings?.enabled} onChange={(event) => void db.plannerReportSettings.put({ key: id, accountId: id, enabled: event.target.checked, time: plannerReportSettings?.time || "18:00" })} /> Напоминать вечером открыть сводку</label>
                      <label>Время<input type="time" value={plannerReportSettings?.time || "18:00"} onChange={(event) => void db.plannerReportSettings.put({ key: id, accountId: id, enabled: !!plannerReportSettings?.enabled, time: event.target.value || "18:00" })} /></label>
                    </div>
                    <p className="planner-report-note">Обещание считается выполненным после отметки «Отметить решённым», зависшим — после ручной отметки. Без подтверждения оно попадёт в «Обещания не подтверждены». Напоминание появится, пока приложение работает.</p>
                  </section>
                  <section className="panel">
                    <div className="panel-head"><div><h2>{plannerView === "day" ? `Задачи на ${new Date(plannerSelectedDay + "T12:00:00").toLocaleDateString("ru-RU", { day: "numeric", month: "long" })}` : ({ today: "Сегодня", upcoming: "Ближайшие", unscheduled: "Без срока", all: "Все задачи" }[plannerView])}</h2><p>Можно создать задачу локально или сразу добавить её в Kaiten.</p></div></div>
                    <div className="planner-view-tabs">{([["day", "Выбранный день"], ["today", "Сегодня"], ["upcoming", "Ближайшие"], ["unscheduled", "Без срока"], ["all", "Все"]] as const).map(([view, label]) => <button key={view} className={plannerView === view ? "selected" : ""} onClick={() => setPlannerView(view)}>{label}</button>)}</div>
                    {(() => {
                      const today = localDayKey(new Date());
                      const shownTasks = activePlannerTasks.filter((task) => {
                        if (plannerView === "day") return task.due === plannerSelectedDay;
                        if (plannerView === "today") return task.due === today && !task.completedAt;
                        if (plannerView === "upcoming") return !!task.due && task.due > today && !task.completedAt;
                        if (plannerView === "unscheduled") return !task.due && !task.completedAt;
                        return true;
                      });
                      return shownTasks.length === 0 ? <div className="empty">{plannerView === "day" ? "На эту дату задач нет" : "Здесь пока пусто"}</div> : shownTasks.map((task) => {
                      const card = task.createdCardId ? cards.find((item) => item.id === task.createdCardId) : undefined;
                      return <div className="task planner-task" key={task.key}>
                        <button className={"planner-complete " + (task.completedAt ? "done" : "")} aria-label={task.completedAt ? "Вернуть в активные" : "Завершить задачу"} onClick={() => void run(() => setPlannerCompleted(task, !task.completedAt))}><Check size={16} /></button>
                        <div className={task.completedAt ? "planner-task-done" : ""}><strong>{task.title}</strong><small>{task.due ? `Срок ${new Date(task.due + "T12:00:00").toLocaleDateString("ru-RU", { day: "numeric", month: "short" })} · ` : "Без срока · "}{boards.find((board) => board.id === task.boardId)?.name || "Локальная задача"}{task.remindAt ? " · напоминание " + fmt(task.remindAt) + (task.remindedAt ? " · отправлено" : "") : ""}{task.state === "created" ? " · Kaiten" : task.state === "creating" ? " · результат импорта не подтверждён" : task.state === "error" ? " · ошибка импорта: " + task.error : " · локально"}</small>{card && taskLink(card)}{task.sourceMessageKey && <button className="text-button" onClick={() => void openMessageSource(task.sourceMessageKey!)}>Исходное сообщение</button>}</div>
                        {task.due !== localDayKey(new Date(Date.now() + 86400000)) && !task.completedAt && <button disabled={busy} onClick={() => void run(() => movePlannerTask(task, localDayKey(new Date(Date.now() + 86400000))))}>На завтра</button>}
                        <button disabled={busy} onClick={() => editPlannerTask(task)}>Изменить</button>
                        {task.state !== "created" && <button className="primary" disabled={busy || a.demo || !a.kaiten || !task.boardId || !task.columnId || !boards.some((board) => board.id === task.boardId)} onClick={() => void run(() => createPlannerTask(task))}><Plus size={14} /> {task.state === "error" ? "Повторить импорт" : "Импортировать"}</button>}
                        <button disabled={busy} onClick={() => void deletePlannerTask(task)}>Удалить</button>
                      </div>;
                      });
                    })()}
                  </section>
                </section>
              )}
              {page === "integrations" && (
                <section className="panel form setup-launch">
                  <h2>Подключение рабочих сервисов</h2>
                  <p>
                    Один мастер проведёт через авторизацию Телемоста и Kaiten.
                  </p>
                  <button
                    className="primary"
                    disabled={a.demo || !installed}
                    onClick={() => {
                      setSetupStep(0);
                      setSetupOpen(true);
                    }}
                  >
                    <Plug size={16} /> Подключить сервисы
                  </button>
                </section>
              )}
              {page === "integrations" && (
                <div className="settings-grid">
                  <section className="panel form">
                    <h2>Яндекс Телемост</h2>
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={!!a.includePrivateChats}
                        disabled={busy || a.demo}
                        onChange={(event) => setPrivateChats(event.target.checked)}
                      />
                      Включать личные чаты
                    </label>
                    {a.yandex && (
                      <div className="connected-service">
                        {requiresAuthorization("Телемост") ? (
                          "Требуется повторная авторизация Телемоста"
                        ) : (
                          <><span className="green-dot" /> Телемост подключён</>
                        )}
                        <button
                          disabled={busy || a.demo}
                          onClick={() =>
                            run(async () => {
                              await clearServiceSecret(id, "yandex");
                              await excludeVaultSecret(id, "yandex");
                              await save({ yandex: false, chatIds: [] });
                              await db.chats
                                .where("accountId")
                                .equals(id)
                                .delete();
                              await db.messages
                                .where("accountId")
                                .equals(id)
                                .delete();
                            })
                          }
                        >
                          Отключить Телемост
                        </button>
                      </div>
                    )}
                    {(!a.yandex || requiresAuthorization("Телемост")) && (
                      <>
                        <p>OAuth-токен с доступом telemost-api:chats.read</p>
                        <TokenForm
                          label="Подключить Телемост"
                          disabled={a.demo || busy}
                          onSubmit={(t) => run(() => connectYandex(t))}
                        />
                        <a
                          href="https://yandex.ru/dev/yandex-360/telemost/ru/access"
                          target="_blank"
                          rel="noreferrer"
                          onClick={desktop ? (event) => {
                            event.preventDefault();
                            void openExternal(event.currentTarget.href);
                          } : undefined}
                        >
                          Как получить токен ↗
                        </a>
                        <YandexAuthorization
                          key={id}
                          accountId={id}
                          disabled={a.demo || busy || !installed}
                          onAuthorized={(token, expires) =>
                            connectYandex(token, true, expires)
                          }
                        />
                      </>
                    )}
                  </section>
                  <section className="panel form">
                    <h2>Kaiten</h2>
                    {a.kaiten && (
                      <div className="connected-service">
                        {requiresAuthorization("Kaiten") ? (
                          "Требуется повторная авторизация Kaiten"
                        ) : (
                          <><span className="green-dot" /> Kaiten подключён</>
                        )} ·{" "}
                        {new URL(a.kaiten).hostname}
                        <button
                          disabled={busy || a.demo}
                          onClick={() =>
                            run(async () => {
                              await clearServiceSecret(id, "kaiten");
                              await excludeVaultSecret(id, "kaiten");
                              await save({
                                kaiten: "",
                                boardIds: [],
                                automation: {
                                  enabled: false,
                                  boardId: 0,
                                  columnId: 0,
                                  after: 0,
                                },
                              });
                              await db.boards
                                .where("accountId")
                                .equals(id)
                                .delete();
                              await db.cards
                                .where("accountId")
                                .equals(id)
                                .delete();
                              await db.links
                                .where("accountId")
                                .equals(id)
                                .delete();
                            })
                          }
                        >
                          Отключить Kaiten
                        </button>
                      </div>
                    )}
                    {(!a.kaiten || requiresAuthorization("Kaiten")) && (
                      <KaitenForm
                        url={a.kaiten}
                        disabled={a.demo || busy}
                        onSubmit={(u, t) => run(() => connectKaiten(u, t))}
                      />
                    )}
                    <div className="kaiten-monitoring-heading">
                      <h3>Что отслеживать</h3>
                      <p className="muted">
                        На выбранных досках проверяются просроченные карточки и изменения срока, колонки и блокировки.
                      </p>
                    </div>
                    <KaitenBoardPicker
                      boards={boards}
                      selectedBoardIds={a.boardIds}
                      onChange={(boardIds) => save({ boardIds })}
                    />
                  </section>
                  <section className="panel form">
                    <h2>ИИ-провайдер</h2>
                    <label>
                      Провайдер
                      <select
                        value={a.ai.provider}
                        onChange={(e) => {
                          const p = e.target.value;
                          void save({
                            ai: {
                              ...a.ai,
                              provider: p,
                              consent: false,
                              endpoint:
                                (
                                  {
                                    openai:
                                      "https://api.openai.com/v1/chat/completions",
                                    deepseek:
                                      "https://api.deepseek.com/chat/completions",
                                    ollama:
                                      "http://localhost:11434/v1/chat/completions",
                                    yandex:
                                      "https://ai.api.cloud.yandex.net/v1/chat/completions",
                                  } as Record<string, string>
                                )[p] || "",
                            },
                          });
                        }}
                      >
                        {[
                          "local",
                          "openai",
                          "deepseek",
                          "yandex",
                          "ollama",
                          "compatible",
                          "gigachat",
                        ].map((p) => (
                          <option key={p}>{p}</option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Endpoint
                      <input
                        value={a.ai.endpoint}
                        onChange={(e) =>
                          save({
                            ai: {
                              ...a.ai,
                              endpoint: e.target.value,
                              consent: false,
                            },
                          })
                        }
                      />
                    </label>
                    <label>
                      Модель
                      <input
                        value={a.ai.model}
                        onChange={(e) =>
                          save({ ai: { ...a.ai, model: e.target.value } })
                        }
                      />
                    </label>
                    {(
                      [
                        "temperature",
                        "maxTokens",
                        "timeout",
                        "limit",
                        "dailyBudget",
                        "inputPrice",
                        "outputPrice",
                      ] as const
                    ).map((f) => (
                      <label key={f}>
                        {
                          {
                            temperature: "Температура",
                            maxTokens: "Максимум токенов",
                            timeout: "Тайм-аут, секунд",
                            limit: "Запросов в день",
                            dailyBudget:
                              "Расчётный бюджет в день (0 — без ограничения)",
                            inputPrice: "Цена 1000 входных токенов",
                            outputPrice: "Цена 1000 выходных токенов",
                          }[f]
                        }
                        <input
                          type="number"
                          step={
                            ["maxTokens", "timeout", "limit"].includes(f)
                              ? 1
                              : 0.001
                          }
                          min={0}
                          value={a.ai[f] ?? 0}
                          onChange={(e) =>
                            save({
                              ai: { ...a.ai, [f]: Number(e.target.value) },
                            })
                          }
                        />
                      </label>
                    ))}
                    <TokenForm
                      label="Сохранить ключ"
                      disabled={
                        a.demo ||
                        busy ||
                        ["local", "openai", "gigachat", "ollama"].includes(
                          a.ai.provider,
                        )
                      }
                      onSubmit={(t) =>
                        run(async () => {
                          await grant(a.ai.endpoint);
                          await setSecret(id, "ai", t);
                          await platformStorage.session.set({
                            ["ai-origin:" + id]: new URL(a.ai.endpoint).origin,
                          });
                        })
                      }
                    />
                    {a.ai.provider === "ollama" && (
                      <button
                        disabled={busy || a.demo}
                        onClick={() => run(() => grant(a.ai.endpoint))}
                      >
                        Разрешить подключение Ollama
                      </button>
                    )}
                    {["openai", "gigachat"].includes(a.ai.provider) && (
                      <p>
                        Прямой автономный режим для этого поставщика недоступен.
                      </p>
                    )}
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={a.ai.consent}
                        onChange={(e) =>
                          save({ ai: { ...a.ai, consent: e.target.checked } })
                        }
                      />{" "}
                      Разрешаю передачу выбранных рабочих данных провайдеру
                    </label>
                  </section>
                </div>
              )}
              {page === "settings" && (
                <div className="settings-grid">
                  <section className="panel form">
                    <h2>Личный профиль</h2>
                    <label>
                      Название аккаунта
                      <input
                        value={a.name}
                        onChange={(e) => save({ name: e.target.value })}
                      />
                    </label>
                    {Object.entries({
                      name: "Имя",
                      surname: "Фамилия",
                      patronymic: "Отчество",
                      login: "Логин",
                      aliases: "Альтернативные имена",
                      yandexId: "ID Яндекса",
                      kaitenId: "ID Kaiten",
                      role: "Должность",
                      department: "Подразделение",
                      projects: "Проекты",
                      systems: "Системы",
                      keywords: "Ключевые слова через запятую",
                      timezone: "Часовой пояс",
                      schedule: "Рабочий график",
                    }).map(([k, label]) => (
                      <label key={k}>
                        {label}
                        <input
                          value={a.profile[k as keyof Profile]}
                          onChange={(e) =>
                            save({
                              profile: { ...a.profile, [k]: e.target.value },
                            })
                          }
                        />
                      </label>
                    ))}
                  </section>
                  <section className="panel form">
                    <h2>Мониторинг</h2>
                    {!extension && <>
                    <h3>Автоматическое создание карточек</h3>
                    <p>
                      Только новые поручения с прямым @-упоминанием вашего
                      логина после включения правила.
                    </p>
                    <label>
                      Доска
                      <select
                        value={a.automation?.boardId || 0}
                        onChange={(e) => {
                          const b = boards.find(
                            (b) => b.id === Number(e.target.value),
                          );
                          void save({
                            automation: {
                              enabled: false,
                              boardId: b?.id || 0,
                              columnId: b?.columns[0]?.id || 0,
                              after: Date.now(),
                            },
                          });
                        }}
                      >
                        <option value={0}>Выберите доску</option>
                        {boards
                          .filter((b) => a.boardIds.includes(b.id))
                          .map((b) => (
                            <option value={b.id} key={b.id}>
                              {b.name}
                            </option>
                          ))}
                      </select>
                    </label>
                    <label>
                      Колонка
                      <select
                        value={a.automation?.columnId || 0}
                        onChange={(e) => {
                          if (a.automation)
                            void save({
                              automation: {
                                ...a.automation,
                                enabled: false,
                                columnId: Number(e.target.value),
                              },
                            });
                        }}
                      >
                        <option value={0}>Выберите колонку</option>
                        {boards
                          .find((b) => b.id === a.automation?.boardId)
                          ?.columns.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name}
                            </option>
                          ))}
                      </select>
                    </label>
                    <label className="check">
                      <input
                        type="checkbox"
                        disabled={
                          a.demo ||
                          !a.kaiten ||
                          !a.yandex ||
                          !a.automation?.columnId
                        }
                        checked={!!a.automation?.enabled}
                        onChange={async (e) => {
                          const checked = e.target.checked;
                          if (
                            a.automation &&
                            (!checked ||
                              await confirmAction(
                                "Разрешить автоматически создавать карточки для новых прямых поручений в выбранной колонке Kaiten?",
                              ))
                          )
                            void save({
                              automation: {
                                ...a.automation,
                                enabled: checked,
                                after: Date.now(),
                              },
                            });
                        }}
                      />{" "}
                      Разрешаю автоматическое создание
                    </label>
                    </>}
                    {desktop && <label className="check">
                      <input
                        type="checkbox"
                        checked={autoStartEnabled}
                        onChange={(event) => void run(() => setAutoStart(event.target.checked))}
                      />{" "}
                      Запускать вместе с Windows
                    </label>}
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={a.enabled}
                        onChange={(e) => save({ enabled: e.target.checked })}
                      />{" "}
                      Включить мониторинг
                    </label>
                    <label>
                      Интервал, минут
                      <select
                        value={a.interval}
                        onChange={(e) =>
                          save({ interval: Number(e.target.value) })
                        }
                      >
                        {[1, 3, 5, 10, 15, 30].map((n) => (
                          <option key={n}>{n}</option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Срок хранения, дней
                      <input
                        type="number"
                        min="1"
                        value={a.retention}
                        onChange={(e) =>
                          save({
                            retention: Math.max(1, Number(e.target.value)),
                          })
                        }
                      />
                    </label>
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={a.notifications}
                        onChange={(e) =>
                          save({ notifications: e.target.checked })
                        }
                      />{" "}
                      Системные уведомления
                    </label>
                    <label>
                      Тихие часы с
                      <input
                        type="time"
                        value={a.quietStart}
                        onChange={(e) => save({ quietStart: e.target.value })}
                      />
                    </label>
                    <label>
                      До
                      <input
                        type="time"
                        value={a.quietEnd}
                        onChange={(e) => save({ quietEnd: e.target.value })}
                      />
                    </label>
                    <h2>Аккаунты</h2>
                    <button
                      onClick={() =>
                        run(async () => {
                          const x = newAccount(
                            "Профиль " + (accounts.length + 1),
                          );
                          await db.accounts.add(x);
                          switchAccount(x.id);
                        })
                      }
                    >
                      <Plus size={16} /> Добавить профиль
                    </button>
                    <button
                      onClick={() =>
                        run(async () => switchAccount(await demo()))
                      }
                    >
                      Открыть демо
                    </button>
                    <button
                      onClick={() =>
                        run(async () => {
                          if (installed) await deleteVault(id);
                          await save({
                            yandex: false,
                            kaiten: "",
                            enabled: false,
                            ai: { ...a.ai, consent: false },
                          });
                        })
                      }
                    >
                      Отключить интеграции
                    </button>
                    <button
                      className="danger"
                      onClick={async () => {
                        if (await confirmAction("Удалить все данные этого аккаунта?"))
                          void run(async () => {
                            if (extension) {
                              const response = await chrome.runtime.sendMessage(
                                { type: "delete-account", accountId: id },
                              );
                              if (!response?.ok)
                                throw Error("Удаление не завершено");
                            } else if (desktop) {
                              await db.accounts.update(id, { enabled: false });
                              await awaitSync(id);
                              await deleteVault(id);
                              await removeAccount(id);
                            } else await removeAccount(id);
                            switchAccount("");
                          });
                      }}
                    >
                      Удалить аккаунт и данные
                    </button>
                    <p>
                      Авторизация сервисов
                    </p>
                    {rememberAuthorizationControl}
                    <p>Можно также сохранить токены в хранилище с паролем.</p>
                    <VaultForm
                      disabled={!installed || a.demo || busy}
                      onSave={(p) => run(() => saveVault(id, p))}
                      onUnlock={(p) => run(() => unlockVault(id, p))}
                    />
                    <button
                      onClick={() =>
                        run(() => download(
                          "settings.json",
                          JSON.stringify(
                            {
                              interval: a.interval,
                              retention: a.retention,
                              notifications: a.notifications,
                              quietStart: a.quietStart,
                              quietEnd: a.quietEnd,
                            },
                            null,
                            2,
                          ),
                        ))
                      }
                    >
                      Экспорт безопасных настроек
                    </button>
                    <label>
                      Импорт настроек
                      <input
                        type="file"
                        accept="application/json"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f)
                            void run(async () => {
                              const v = JSON.parse(await f.text());
                              if (
                                ![1, 3, 5, 10, 15, 30].includes(v.interval) ||
                                !Number.isInteger(v.retention) ||
                                v.retention < 1 ||
                                typeof v.notifications !== "boolean" ||
                                !/^\d{2}:\d{2}$/.test(v.quietStart) ||
                                !/^\d{2}:\d{2}$/.test(v.quietEnd)
                              )
                                throw Error("Некорректные настройки");
                              await save({
                                interval: v.interval,
                                retention: v.retention,
                                notifications: v.notifications,
                                quietStart: v.quietStart,
                                quietEnd: v.quietEnd,
                              });
                            });
                        }}
                      />
                    </label>
                  </section>
                  <section className="panel form">
                    <h2>Обновление приложения</h2>
                    {desktop ? (
                      <>
                        <p className="muted">Установленная версия: {desktopUpdate.version || "…"}</p>
                        <button disabled={desktopUpdate.working || desktopUpdate.ready} onClick={() => void desktopUpdate.checkUpdates()}>
                          <RefreshCw size={16} /> Проверить обновления
                        </button>
                        <p role="status">{desktopUpdate.message}</p>
                        {desktopUpdate.ready && (
                          <button className="primary" disabled={busy || desktopUpdate.working} onClick={() => void desktopUpdate.install(true)}>
                            Установить и перезапустить
                          </button>
                        )}
                        {desktopUpdate.notes && (
                          <details>
                            <summary>Что нового</summary>
                            <p style={{ whiteSpace: "pre-wrap" }}>{desktopUpdate.notes}</p>
                          </details>
                        )}
                        <p className="muted">Автоматическая проверка при запуске и каждый час.</p>
                      </>
                    ) : (<>
                    <p className="muted">
                      Установленная версия: {extension ? chrome.runtime.getManifest().version : "0.1.0"}
                    </p>
                    <button disabled={updateBusy} onClick={() => void checkForUpdates()}>
                      <RefreshCw size={16} />
                      {updateBusy ? "Проверяем…" : "Проверить обновления"}
                    </button>
                    {updateMessage && <p role="status">{updateMessage}</p>}
                    {updateRelease && (
                      <button
                        className="primary"
                        onClick={() => void chrome.tabs.create({ url: updateRelease.url })}
                      >
                        <Download size={16} /> Скачать версию {updateRelease.version}
                      </button>
                    )}
                    <p className="muted">
                      Установите загруженную версию приложения после завершения скачивания.
                    </p>
                    </>)}
                  </section>
                </div>
              )}
              {extension && selection && page === "assistant" && (
                <section className="panel form">
                  <h2>Выделенный текст</h2>
                  <textarea aria-label="Выделенный текст" value={selection.text} onChange={(e) => setSelection({ ...selection, text: e.target.value })} />
                  <button disabled={busy || !selection.text.trim()} onClick={() => {
                    const text = selection.text.trim();
                    const m: Message = { key: id + ":selection:" + selection.id, accountId: id, id: selection.id, chatId: "selection", chatName: "Выделенный текст", author: "", authorId: "", text, time: Date.now(), own: false, resolved: false, ...classify(text, a.profile, false, false) };
                    if (selection.action === "selection-card") { startDraft(m); return; }
                    void run(async () => {
                      if (a.ai.provider === "local") {
                        if (selection.action === "selection-reply") throw Error("Для подготовки ответа подключите ИИ в интеграциях");
                        setResult(m.category.map((category) => labels[category]).join(", ") + "\n" + m.reason);
                      } else setResult(await answer(a, selection.action === "selection-reply" ? "Подготовь краткий ответ на выделенный текст" : "Проанализируй только выделенный текст, выдели задачи и важные сведения", [m], []));
                    });
                  }}>{selection.action === "selection-card" ? "Подготовить карточку" : selection.action === "selection-reply" ? "Подготовить ответ" : "Проанализировать"}</button>
                  <pre className="result">{result}</pre>
                  {result && <button onClick={() => run(() => navigator.clipboard.writeText(result))}>Копировать результат</button>}
                  <button onClick={() => { setSelection(undefined); setResult(""); }}>Закрыть</button>
                </section>
              )}
              {page === "assistant" && (!extension || !selection) && (
                <section className="panel form">
                  <h2>Спросите о рабочем дне</h2>
                  <div className="prompt-template-head">
                    <h3>Мои шаблоны</h3>
                    <button onClick={() => { setEditingTemplate(""); setTemplateName(""); setTemplatePrompt(""); setTemplateEditorOpen(true); }}>
                      <Plus size={15} /> Новый шаблон
                    </button>
                  </div>
                  {promptTemplates.length > 0 && <div className="suggestions">
                    {promptTemplates.map((template) => <div className="prompt-template" key={template.key}>
                      <button onClick={() => setQuestion(template.prompt)} title="Вставить шаблон в вопрос">{template.name}</button>
                      <button aria-label={`Изменить шаблон ${template.name}`} onClick={() => { setEditingTemplate(template.key); setTemplateName(template.name); setTemplatePrompt(template.prompt); setTemplateEditorOpen(true); }}>Изменить</button>
                      <button aria-label={`Удалить шаблон ${template.name}`} onClick={() => void run(() => db.promptTemplates.delete(template.key))}>Удалить</button>
                    </div>)}
                  </div>}
                  {templateEditorOpen && <div className="prompt-template-editor">
                    <label>Название шаблона<input value={templateName} onChange={(e) => setTemplateName(e.target.value)} placeholder="Например, Итоги дня" /></label>
                    <label>Текст запроса<textarea value={templatePrompt} onChange={(e) => setTemplatePrompt(e.target.value)} placeholder="Что важно учесть при ответе?" /></label>
                    <div className="suggestions">
                      <button className="primary" disabled={!templateName.trim() || !templatePrompt.trim()} onClick={() => void run(async () => {
                        if (!id) return;
                        const template: PromptTemplate = { key: editingTemplate || crypto.randomUUID(), accountId: id, name: templateName.trim(), prompt: templatePrompt.trim(), updatedAt: Date.now() };
                        await db.promptTemplates.put(template);
                        setEditingTemplate(""); setTemplateName(""); setTemplatePrompt(""); setTemplateEditorOpen(false);
                      })}>Сохранить шаблон</button>
                      <button onClick={() => { setEditingTemplate(""); setTemplateName(""); setTemplatePrompt(""); setTemplateEditorOpen(false); }}>Свернуть</button>
                    </div>
                  </div>}
                  <div className="suggestions">
                    {[
                      "Кто ожидает от меня ответа?",
                      "Какие задачи просрочены?",
                      "Что я обещал выполнить?",
                      ...(!extension ? ["Подготовь отчёт за день"] : []),
                    ].map((q) => (
                      <button key={q} onClick={() => setQuestion(q)}>
                        {q}
                      </button>
                    ))}
                  </div>
                  <textarea
                    value={question}
                    onChange={(e) => setQuestion(e.target.value)}
                    placeholder="Ваш вопрос"
                  />
                  <button
                    className="primary"
                    disabled={!question || busy}
                    onClick={() =>
                      run(async () => {
                        if (!a) return;
                        setResult(await answer(
                          extension ? { ...a, ai: { ...a.ai, provider: "local" } } : a,
                          question,
                          onlineMessages.filter((message) => message.accountId === id),
                          onlineCards.filter((card) => card.accountId === id),
                        ));
                      })
                    }
                  >
                    <Sparkles size={16} /> Спросить
                  </button>
                  <pre className="result">{result}</pre>
                </section>
              )}
              {!extension && page === "reports" && (
                <section className="panel form">
                  <h2>Рабочая сводка</h2>
                  <label>
                    Вид отчёта
                    <select
                      value={reportKind}
                      onChange={(e) => setReportKind(e.target.value)}
                    >
                      {Object.entries({
                        all: "Общая сводка",
                        questions: "Нерешённые вопросы",
                        assignments: "Поручения",
                        commitments: "Обещания",
                        overdue: "Просроченные задачи",
                        kaiten: "Карточки Kaiten",
                        incidents: "Инциденты",
                        messages: "Рабочие чаты",
                      }).map(([v, l]) => (
                        <option key={v} value={v}>
                          {l}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Период
                    <select
                      value={days}
                      onChange={(e) => setDays(Number(e.target.value))}
                    >
                      <option value={1}>За день</option>
                      <option value={7}>За неделю</option>
                    </select>
                  </label>
                  <div className="suggestions">
                    <button
                      onClick={() =>
                        run(() => download(
                          "report.csv",
                          csv(report(messages, cards, days, reportKind)),
                        ))
                      }
                    >
                      CSV
                    </button>
                    <button
                      onClick={() =>
                        run(() => download(
                          "report.md",
                          markdown(report(messages, cards, days, reportKind)),
                        ))
                      }
                    >
                      Markdown
                    </button>
                  </div>
                  <pre className="result">
                    {markdown(report(messages, cards, days, reportKind))}
                  </pre>
                </section>
              )}
              {page === "notifications" && (
                <section className="panel">
                  <div className="panel-head">
                    <h2>Центр уведомлений</h2>
                    <button
                      onClick={() =>
                        run(async () => {
                          await db.notifications
                            .where("accountId")
                            .equals(id)
                            .modify({ read: true });
                          await badge();
                        })
                      }
                    >
                      Прочитать все
                    </button>
                  </div>
                  {notices.map((n) => (
                    <div className="task" key={n.key}>
                      <Bell size={18} />
                      <div>
                        <strong>{n.title}</strong>
                        {(() => {
                          const message = messages.find((item) => item.key === n.source);
                          return message ? (
                            <>
                              <small>{message.chatName}{message.author ? ` · ${message.author}` : ""}</small>
                              <p className="notice-preview">{message.text}</p>
                            </>
                          ) : null;
                        })()}
                        <small>{fmt(n.time)}</small>
                        {(() => {
                          const cardId = n.cardId ?? Number(n.source.match(/^(?:overdue|change):(\d+)/)?.[1]);
                          const card = cards.find((item) => item.id === cardId);
                          return card ? taskLink(card) : null;
                        })()}
                      </div>
                      <span>{n.read ? "Прочитано" : "Новое"}</span>
                    </div>
                  ))}
                  {!notices.length && (
                    <div className="empty">Нет уведомлений</div>
                  )}
                </section>
              )}
              {!extension && page === "diagnostics" && (
                <section className="panel form">
                  <h2>Состояние сервисов</h2>
                  {cursors
                    .filter((c) => !c.service.startsWith("chat:"))
                    .map((c) => (
                      <div key={c.key}>
                        <strong>{c.service}</strong>
                        <p>
                          {c.error || "Успешно"} ·{" "}
                          {c.last ? fmt(c.last) : "Нет успешных запросов"}
                          {c.error && c.failures ? ` · ошибок подряд: ${c.failures}` : ""}
                          {c.error && c.next > Date.now() ? ` · повтор: ${fmt(c.next)}` : ""}
                        </p>
                        {c.error && (
                          <p className="muted">
                            {c.error.includes("HTTP 429")
                              ? "Сервис ограничил частоту запросов: приложение получило больше запросов, чем разрешено за текущий период. Это временный лимит API, а не ошибка пароля. Синхронизация этого сервиса отложена до времени повтора; новые ошибки подряд увеличивают паузу. После снятия ограничения запросы возобновятся автоматически."
                              : c.error.includes("HTTP 401")
                                ? "Сервис отклонил авторизацию (401). Проверьте подключение аккаунта и повторно авторизуйте его. До успешной авторизации данные этого сервиса не обновляются."
                                : c.error.includes("HTTP 403")
                                  ? "Сервис запретил запрос (403): у подключённого аккаунта нет доступа к ресурсу либо авторизация требует обновления. Проверьте права и подключение аккаунта."
                                  : c.error.startsWith("HTTP ")
                                    ? "Сервис вернул ошибку HTTP. Код выше показывает ответ API; синхронизация временно повторяется по расписанию. Если ошибка сохраняется, проверьте доступность сервиса и попробуйте переподключить аккаунт."
                                    : "Запрос не завершился: возможна сетевая проблема или недоступность сервиса. Синхронизация автоматически повторится по расписанию."}
                          </p>
                        )}
                      </div>
                    ))}
                  {status && <p role="status">{status}</p>}
                  {a.enabled ? <p>Мониторинг включён · интервал {a.interval} мин · приложение продолжает работать в трее.</p> : <p>Мониторинг выключен для этого аккаунта.</p>}
                  <p>
                    Сообщений: {messageCounts.$total || 0} · Карточек: {taskCounts.total}
                  </p>
                  <p>
                    {desktop ? "Desktop-приложение" : "Предпросмотр"}
                  </p>
                  <button
                    onClick={() =>
                      run(async () => {
                        const s = await navigator.storage.estimate();
                        setStatus(
                          "Хранилище: " +
                            Math.round((s.usage || 0) / 1024) +
                            " КБ",
                        );
                      })
                    }
                  >
                    Проверить хранилище
                  </button>
                </section>
              )}
            </>
          )}
        </div>
      </main>
      {(draft || edit) && (
        <div className="overlay">
          <section className="panel form dialog">
            <h2>{draft ? "Проект карточки" : "Изменить карточку"}</h2>
            <label>
              Название
              <input value={title} onChange={(e) => setTitle(e.target.value)} />
            </label>
            <label>
              Срок
              <input
                type="date"
                value={due}
                onChange={(e) => setDue(e.target.value)}
              />
            </label>
            {draft && (
              <>
                <p>{draft.text}</p>
                <label>
                  Доска
                  <select
                    value={boardId}
                    onChange={(e) => {
                      const b = boards.find(
                        (b) => b.id === Number(e.target.value),
                      );
                      setBoardId(b?.id || 0);
                      setColumnId(b?.columns[0]?.id || 0);
                    }}
                  >
                    {boards.map((b) => (
                      <option value={b.id} key={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </label>
              </>
            )}
            <label>
              Колонка
              <select
                value={columnId}
                onChange={(e) => setColumnId(Number(e.target.value))}
              >
                {boards
                  .find((b) => b.id === (draft ? boardId : edit?.boardId))
                  ?.columns.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              Ответственный
              <select
                value={responsible}
                onChange={(e) => setResponsible(e.target.value)}
              >
                <option value="">Не назначен</option>
                {kaitenUsers.map((user) => (
                  <option key={user.id} value={user.id}>
                    {user.username ? `@${user.username} · ` : ""}{user.full_name || `Пользователь ${user.id}`}
                  </option>
                ))}
                {responsible && !kaitenUsers.some((user) => String(user.id) === responsible) && (
                  <option value={responsible}>Ответственный #{responsible}</option>
                )}
              </select>
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={urgent}
                onChange={(e) => setUrgent(e.target.checked)}
              />{" "}
              Срочная карточка (ASAP)
            </label>
            {edit && !a?.demo && (
              <>
                <button
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      if (a)
                        setCardComments(
                          await kaiten.comments(
                            a,
                            (await secret(id, "kaiten")) || "",
                            edit.id,
                          ),
                        );
                    })
                  }
                >
                  Загрузить комментарии
                </button>
                {cardComments.map((c) => (
                  <p key={c.id}>{c.text}</p>
                ))}
                <label>
                  Новый комментарий
                  <textarea
                    value={comment}
                    onChange={(e) => setComment(e.target.value)}
                  />
                </label>
                <button
                  disabled={!comment.trim() || busy}
                  onClick={async () => {
                    if (await confirmAction("Добавить комментарий в Kaiten?"))
                      void run(async () => {
                        if (a) {
                          await kaiten.addComment(
                            a,
                            (await secret(id, "kaiten")) || "",
                            edit.id,
                            comment,
                          );
                          setComment("");
                          setCardComments(
                            await kaiten.comments(
                              a,
                              (await secret(id, "kaiten")) || "",
                              edit.id,
                            ),
                          );
                        }
                      });
                  }}
                >
                  Добавить комментарий
                </button>
              </>
            )}
            <div className="suggestions">
              <button
                onClick={() => {
                  setDraft(undefined);
                  setEdit(undefined);
                }}
              >
                Отмена
              </button>
              <button
                className="primary"
                disabled={busy || !title || !columnId}
                onClick={() =>
                  run(async () => {
                    if (!a) return;
                    if (draft) {
                      if (a.demo) {
                        if (await db.links.get(draft.key))
                          throw Error("Карточка уже создана");
                        const n = Date.now();
                        await db.transaction(
                          "rw",
                          db.cards,
                          db.links,
                          async () => {
                            await db.cards.add({
                              key: id + ":" + n,
                              accountId: id,
                              id: n,
                              title,
                              description: draft.text,
                              boardId,
                              columnId,
                              due,
                              done: false,
                              blocked: false,
                              priority: urgent ? 1 : 0,
                              responsibleId: responsible
                                ? Number(responsible)
                                : undefined,
                            });
                            await db.links.add({
                              key: draft.key,
                              accountId: id,
                              cardId: n,
                              state: "created",
                            });
                          },
                        );
                      } else {
                        const created = await kaiten.createCard(
                          a,
                          (await secret(id, "kaiten")) || "",
                          draft,
                          boardId,
                          columnId,
                          title,
                          due,
                          responsible ? Number(responsible) : undefined,
                          urgent,
                        );
                        setOnlineCards((current) => [...current.filter((item) => item.id !== created.id), created]);
                      }
                    } else if (edit) {
                      if (a.demo)
                        await db.cards.update(edit.key, {
                          title,
                          due,
                          columnId,
                          priority: urgent ? 1 : 0,
                          responsibleId: responsible
                            ? Number(responsible)
                            : undefined,
                        });
                      else {
                        const updated = await kaiten.updateCard(
                          a,
                          (await secret(id, "kaiten")) || "",
                          edit.id,
                          {
                            title,
                            due_date: due,
                            column_id: columnId,
                            asap: urgent,
                            ...(responsible
                              ? { responsible_id: Number(responsible) }
                              : {}),
                          },
                        );
                        setOnlineCards((current) => current.map((item) => item.id === updated.id ? updated : item));
                      }
                    }
                    setDraft(undefined);
                    setEdit(undefined);
                  })
                }
              >
                Подтвердить
              </button>
            </div>
            {status && <p>{status}</p>}
          </section>
        </div>
      )}
      {setup}
    </div>
  );
}
function YandexAuthorization({
  accountId,
  disabled,
  onAuthorized,
}: {
  accountId: string;
  disabled: boolean;
  onAuthorized: (token: string, expires: number) => Promise<unknown>;
}) {
  const [code, setCode] = useState("");
  const [verificationUrl, setVerificationUrl] = useState("");
  const [restoring, setRestoring] = useState(installed);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!installed) return;
    let active = true;
    void pendingOAuthUrl(accountId)
      .then((url) => {
        if (active) setVerificationUrl(url);
      })
      .catch(() => {
        if (active) setError("Не удалось восстановить авторизацию");
      })
      .finally(() => {
        if (active) setRestoring(false);
      });
    return () => {
      active = false;
    };
  }, [accountId]);
  async function authorize() {
    setWorking(true);
    setCode("");
    setError("");
    try {
      setVerificationUrl(await beginOAuth(accountId, yandexClientId));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Ошибка авторизации");
    } finally {
      setWorking(false);
    }
  }
  async function confirm() {
    setWorking(true);
    setError("");
    try {
      const result = await finishOAuth(accountId, code);
      await onAuthorized(result.token, result.expires);
      setVerificationUrl("");
      setCode("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Ошибка авторизации");
    } finally {
      setWorking(false);
    }
  }
  return (
    <div className="yandex-auth">
      <h3>Войти через Яндекс</h3>
      <p className="muted">
        Откройте QR-код, подтвердите доступ на странице Яндекса и введите
        полученный там код подтверждения в приложении.
      </p>
      <button
        className="primary"
        disabled={disabled || working || restoring}
        onClick={() => void authorize()}
      >
        {verificationUrl ? "Начать заново" : "Авторизоваться в Яндексе"}
      </button>
      {verificationUrl && (
        <>
          <div
            className="yandex-qr"
            aria-label="QR-код для страницы авторизации Яндекса"
          >
            <QRCodeSVG value={verificationUrl} size={240} level="M" marginSize={4} />
            <span>Отсканируйте, чтобы открыть страницу Яндекса</span>
          </div>
          <button
            disabled={working}
            onClick={() => void openExternal(verificationUrl)}
          >
            Открыть страницу подтверждения
          </button>
          <form onSubmit={(event) => {
            event.preventDefault();
            void confirm();
          }}>
            <label>
              Код подтверждения от Яндекса
              <input
                value={code}
                onChange={(event) => setCode(event.target.value)}
                autoComplete="off"
                inputMode="numeric"
              />
            </label>
            <button
              className="primary"
              disabled={disabled || working || !code.trim()}
            >
              {working ? "Проверяем код…" : "Подтвердить код"}
            </button>
          </form>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
function VaultForm({
  disabled,
  onSave,
  onUnlock,
}: {
  disabled: boolean;
  onSave: (p: string) => void;
  onUnlock: (p: string) => void;
}) {
  const [password, setPassword] = useState("");
  return (
    <>
      <label>
        Пароль хранилища
        <input
          type="password"
          value={password}
          autoComplete="new-password"
          onChange={(e) => setPassword(e.target.value)}
        />
      </label>
      <div className="suggestions">
        <button
          disabled={disabled || password.length < 12}
          onClick={() => {
            onSave(password);
            setPassword("");
          }}
        >
          Зашифровать токены
        </button>
        <button
          disabled={disabled || !password}
          onClick={() => {
            onUnlock(password);
            setPassword("");
          }}
        >
          Разблокировать
        </button>
      </div>
    </>
  );
}
function TokenForm({
  label,
  disabled,
  onSubmit,
}: {
  label: string;
  disabled: boolean;
  onSubmit: (t: string) => void;
}) {
  const [token, setToken] = useState("");
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(token);
        setToken("");
      }}
    >
      <label>
        API-токен
        <input
          type="password"
          autoComplete="off"
          value={token}
          onChange={(e) => setToken(e.target.value)}
        />
      </label>
      <button disabled={disabled || !token}>{label}</button>
    </form>
  );
}
function KaitenForm({
  url,
  disabled,
  onSubmit,
}: {
  url: string;
  disabled: boolean;
  onSubmit: (u: string, t: string) => void;
}) {
  const [address, setAddress] = useState(url);
  const [token, setToken] = useState("");
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(address, token);
        setToken("");
      }}
    >
      <label>
        Адрес организации
        <input
          placeholder="https://company.kaiten.ru"
          value={address}
          onChange={(e) => setAddress(e.target.value)}
        />
      </label>
      <label>
        API-токен
        <input
          type="password"
          autoComplete="off"
          value={token}
          onChange={(e) => setToken(e.target.value)}
        />
      </label>
      <button disabled={disabled || !address || !token}>
        Подключить Kaiten
      </button>
    </form>
  );
}
function KaitenBoardPicker({
  boards,
  selectedBoardIds,
  onChange,
}: {
  boards: Board[];
  selectedBoardIds: number[];
  onChange: (boardIds: number[]) => void;
}) {
  const [selectedSpaceId, setSelectedSpaceId] = useState<number>();
  const [query, setQuery] = useState("");
  const spaceMap = new Map<number, string>();
  for (const board of boards) {
    const placements = board.spaces?.length
      ? board.spaces
      : board.spaceId != null
        ? [{ id: board.spaceId, name: board.spaceName || `Пространство ${board.spaceId}` }]
        : [];
    for (const space of placements) spaceMap.set(space.id, space.name);
  }
  const spaces = [...spaceMap].map(([id, name]) => ({ id, name }))
    .sort((left, right) => left.name.localeCompare(right.name, "ru"));
  const activeSpaceId = spaces.some((space) => space.id === selectedSpaceId)
    ? selectedSpaceId
    : spaces[0]?.id;
  const visibleBoards = boards.filter((board) =>
    (board.spaces?.length
      ? board.spaces.some((space) => space.id === activeSpaceId)
      : board.spaceId === activeSpaceId) &&
    board.name.toLocaleLowerCase("ru").includes(query.trim().toLocaleLowerCase("ru")),
  );
  const selectedBoards = selectedBoardIds.map((boardId) => boards.find((board) => board.id === boardId));
  const selectedSpaceCount = new Set(
    selectedBoards.flatMap((board) => board?.spaces?.map((space) => space.id) ?? (board?.spaceId != null ? [board.spaceId] : [])),
  ).size;
  return (
    <div className="kaiten-board-picker">
      <label>
        Пространство
        <select
          aria-label="Пространство Kaiten"
          value={activeSpaceId ?? ""}
          onChange={(event) => setSelectedSpaceId(Number(event.target.value))}
        >
          {!spaces.length && <option value="">Пространства не найдены</option>}
          {spaces.map((space) => (
            <option key={space.id} value={space.id}>{space.name}</option>
          ))}
        </select>
      </label>
      <label className="kaiten-board-search">
        Найти доску
        <input
          type="search"
          placeholder="Название доски"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </label>
      <div className="kaiten-board-list" aria-label="Доски пространства">
        {visibleBoards.length ? visibleBoards.map((board) => (
          <label className="check" key={board.key}>
            <input
              type="checkbox"
              checked={selectedBoardIds.includes(board.id)}
              onChange={(event) =>
                onChange(
                  event.target.checked
                    ? [...new Set([...selectedBoardIds, board.id])]
                    : selectedBoardIds.filter((id) => id !== board.id),
                )
              }
            />
            {board.name}
            {(board.spaces?.length ?? 0) > 1 && <span className="muted">Общая доска</span>}
          </label>
        )) : <p className="muted">{boards.length ? "Подходящие доски не найдены." : "Доски не загружены. Подключите Kaiten или обновите данные."}</p>}
      </div>
      <details className="kaiten-selected-boards">
        <summary>
          Выбрано досок: {selectedBoardIds.length}
          {selectedSpaceCount > 0 && <span className="muted"> · пространств: {selectedSpaceCount}</span>}
        </summary>
        {selectedBoardIds.length ? (
          <ul>
            {selectedBoardIds.map((boardId) => {
              const board = boards.find((item) => item.id === boardId);
              return (
                <li key={boardId}>
                  <span>{board?.name ?? `Доска ${boardId} (не найдена)`}</span>
                  <button
                    type="button"
                    className="kaiten-board-remove"
                    aria-label={`Убрать доску ${board?.name ?? boardId}`}
                    onClick={() => onChange(selectedBoardIds.filter((id) => id !== boardId))}
                  >
                    Убрать
                  </button>
                </li>
              );
            })}
          </ul>
        ) : <p className="muted">Доски ещё не выбраны.</p>}
      </details>
    </div>
  );
}
if (desktop) {
  let running = false;
  const monitor = async () => {
    if (running) return;
    running = true;
    try { await tick(); } catch { /* Retry on the next tick. */ } finally { running = false; }
  };
  void monitor();
  window.setInterval(() => void monitor(), 60000);
}
createRoot(document.getElementById("root")!).render(<App />);
