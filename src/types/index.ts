export type Category =
  | "mentions"
  | "questions"
  | "assignments"
  | "commitments"
  | "incidents"
  | "messages";
export interface Account {
  id: string;
  name: string;
  demo: boolean;
  profile: Profile;
  yandex: boolean;
  includePrivateChats?: boolean;
  kaiten: string;
  setupCompleted?: boolean;
  chatIds: string[];
  boardIds: number[];
  enabled: boolean;
  interval: number;
  retention: number;
  notifications: boolean;
  quietStart: string;
  quietEnd: string;
  ai: AIConfig;
  automation?: {
    enabled: boolean;
    boardId: number;
    columnId: number;
    after: number;
  };
}
export interface Profile {
  name: string;
  surname: string;
  patronymic: string;
  login: string;
  aliases: string;
  yandexId: string;
  kaitenId: string;
  role: string;
  department: string;
  projects: string;
  systems: string;
  keywords: string;
  timezone: string;
  schedule: string;
}
export interface AIConfig {
  provider: string;
  endpoint: string;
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
  blocked: boolean;
  priority: number;
  ownerId?: number;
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
  sourceMessageKey?: string;
  due: string;
  remindAt?: number;
  remindedAt?: number;
  boardId: number;
  columnId: number;
  createdCardId?: number;
  kaitenCardId?: number;
  completedAt?: number;
  state: "draft" | "creating" | "created" | "error";
  error?: string;
  updatedAt: number;
}
export interface KaitenCompletion {
  key: string;
  accountId: string;
  cardId: number;
  title: string;
  boardId: number;
  completedAt: number;
}
export interface PlannerReportSettings {
  key: string;
  accountId: string;
  enabled: boolean;
  time: string;
}
export interface PromptTemplate {
  key: string;
  accountId: string;
  name: string;
  prompt: string;
  updatedAt: number;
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
  cursor?: string;
}
export const emptyProfile: Profile = {
  name: "",
  surname: "",
  patronymic: "",
  login: "",
  aliases: "",
  yandexId: "",
  kaitenId: "",
  role: "",
  department: "",
  projects: "",
  systems: "",
  keywords: "",
  timezone: "Europe/Moscow",
  schedule: "09:00–18:00",
};
export function newAccount(name: string, demo = false): Account {
  return {
    id: crypto.randomUUID(),
    name,
    demo,
    profile: { ...emptyProfile },
    yandex: false,
    kaiten: "",
    setupCompleted: false,
    chatIds: [],
    boardIds: [],
    enabled: false,
    interval: 5,
    retention: 30,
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
