export interface Account {
  id: string;
  name: string;
  demo: boolean;
  profile: Profile;
  kaiten: string;
  boardIds: number[];
  enabled: boolean;
  interval: number;
  notifications: boolean;
  quietStart: string;
  quietEnd: string;
  ai: AIConfig;
}
export interface Profile {
  name: string;
  surname: string;
  kaitenId: string;
  login: string;
  aliases: string;
  keywords: string;
  timezone: string;
  schedule: string;
  workdays?: number[];
  role: string;
  department: string;
  projects: string;
  systems: string;
}
export type Category =
  | "mentions"
  | "questions"
  | "assignments"
  | "commitments"
  | "incidents"
  | "messages";
export interface Message {
  key: string;
  accountId: string;
  id: string;
  chatId: string;
  chatName: string;
  author: string;
  authorId: string;
  text: string;
  time: number;
  category: Category[];
  confidence: number;
  reason: string;
  resolved: boolean;
  commitmentBlocked?: boolean;
  threadId?: string;
  replyIds?: string[];
  unread?: boolean;
  own: boolean;
}
export interface Chat {
  key: string;
  accountId: string;
  id: string;
  name: string;
  type: string;
  unread: boolean;
}
export interface AIConfig {
  provider: string;
  endpoint: string;
  /** Origin approved for the saved provider key. Stored with account settings so updates preserve it. */
  boundOrigin?: string;
  model: string;
  temperature: number;
  maxTokens: number;
  timeout: number;
  limit: number;
  dailyBudget?: number;
  inputPrice?: number;
  outputPrice?: number;
  consent: boolean;
}
export interface Board {
  key: string;
  accountId: string;
  id: number;
  name: string;
  spaceId?: number;
  spaceName?: string;
  spaces?: { id: number; name: string }[];
  columns: { id: number; name: string }[];
}
export interface Card {
  key: string;
  accountId: string;
  id: number;
  title: string;
  description: string;
  boardId: number;
  columnId: number;
  due: string;
  done: boolean;
  state: 1 | 2 | 3;
  blocked: boolean;
  priority: number;
  ownerId?: number;
  requesterId?: number | null;
  responsibleId?: number | null;
  participantIds?: number[];
  spaceId?: number;
}
export interface PlannerTask {
  key: string;
  accountId: string;
  id: string;
  title: string;
  description: string;
  due: string;
  plannedStartAt?: number;
  estimatedMinutes?: number;
  remindAt?: number;
  remindedAt?: number;
  boardId: number;
  columnId: number;
  previousColumnId?: number;
  createdCardId?: number;
  kaitenCardId?: number;
  completedAt?: number;
  excludedFromPlanner?: boolean;
  workReturnColumnId?: number;
  lastKaitenState?: 1 | 2 | 3;
  state: "draft" | "creating" | "created" | "error";
  error?: string;
  updatedAt: number;
}
export type PlannerBotId =
  | "day-start"
  | "task-switch"
  | "overrun"
  | "day-summary"
  | "work-sync"
  | "deadlines"
  | "schedule-conflicts";
export interface PlannerBotSettings {
  key: string;
  accountId: string;
  enabled: Record<PlannerBotId, boolean>;
  switchLeadMinutes: number;
  overrunPercent: number;
  deadlineLeadDays?: number;
  updatedAt: number;
}
export interface PlannerBotRun {
  key: string;
  accountId: string;
  botId: PlannerBotId;
  taskKey?: string;
  time: number;
  message: string;
}
export interface PlannerTimeEntry {
  key: string;
  accountId: string;
  taskKey: string;
  startedAt: number;
  endedAt?: number;
  durationMs?: number;
  source: "timer" | "manual" | "kaiten";
  note?: string;
  kaitenCardId?: number;
  kaitenLogId?: number;
  syncError?: string;
}
export interface KaitenCompletion {
  key: string;
  accountId: string;
  cardId: number;
  title: string;
  boardId: number;
  completedAt: number;
}
export interface Notice {
  key: string;
  accountId: string;
  title: string;
  time: number;
  read: boolean;
  source: string;
  cardId?: number;
}
export interface Cursor {
  key: string;
  accountId: string;
  service: string;
  last: number;
  error: string;
  next: number;
  failures: number;
}
export const emptyProfile: Profile = {
  name: "",
  surname: "",
  kaitenId: "",
  login: "",
  aliases: "",
  keywords: "",
  timezone: "Europe/Moscow",
  schedule: "09:00–18:00",
  workdays: [1, 2, 3, 4, 5],
  role: "",
  department: "",
  projects: "",
  systems: "",
};
export function newAccount(name: string, demo = false): Account {
  return {
    id: crypto.randomUUID(),
    name,
    demo,
    profile: { ...emptyProfile },
    kaiten: "",
    boardIds: [],
    enabled: false,
    interval: 5,
    notifications: true,
    quietStart: "22:00",
    quietEnd: "08:00",
    ai: {
      provider: "local",
      endpoint: "",
      model: "",
      temperature: 0.2,
      maxTokens: 1000,
      timeout: 30,
      limit: 20,
      consent: false,
    },
  };
}
