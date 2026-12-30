import Dexie, { type Table } from "dexie";
import type {
  Account,
  Message,
  Chat,
  Board,
  Card,
  PlannerTask,
  Notice,
  Cursor,
  PromptTemplate,
  KaitenCompletion,
  PlannerReportSettings,
} from "../types";
export interface EncryptedAuthorization {
  iv: Uint8Array<ArrayBuffer>;
  cipher: ArrayBuffer;
}
export interface RememberedAuthorization {
  accountId: string;
  key: CryptoKey;
  yandex?: EncryptedAuthorization;
  kaiten?: EncryptedAuthorization;
}
class Database extends Dexie {
  accounts!: Table<Account, string>;
  messages!: Table<Message, string>;
  chats!: Table<Chat, string>;
  boards!: Table<Board, string>;
  cards!: Table<Card, string>;
  notifications!: Table<Notice, string>;
  cursors!: Table<Cursor, string>;
  rememberedAuth!: Table<RememberedAuthorization, string>;
  links!: Table<
    { key: string; accountId: string; cardId: number; state: string },
    string
  >;
  usage!: Table<
    { key: string; accountId: string; count: number; estimatedCost?: number },
    string
  >;
  plannerTasks!: Table<PlannerTask, string>;
  kaitenCompletions!: Table<KaitenCompletion, string>;
  plannerReportSettings!: Table<PlannerReportSettings, string>;
  promptTemplates!: Table<PromptTemplate, string>;
  constructor() {
    super("ai-chat-manager");
    this.version(1).stores({
      accounts: "id",
      messages: "key,accountId,[accountId+time],chatId,*category",
      chats: "key,accountId",
      boards: "key,accountId",
      cards: "key,accountId",
      notifications: "key,accountId,[accountId+time]",
      cursors: "key,accountId",
      links: "key,accountId",
      usage: "key,accountId",
    });
    this.version(2).stores({
      messages:
        "key,accountId,[accountId+time],chatId,*category,[accountId+chatId]",
      cards: "key,accountId,[accountId+boardId]",
    });
    this.version(3).stores({ rememberedAuth: "accountId" });
    this.version(4).stores({ plannerTasks: "key,accountId,[accountId+updatedAt]" });
    this.version(5).stores({ promptTemplates: "key,accountId,[accountId+updatedAt]" });
    this.version(6)
      .stores({})
      .upgrade(async (tx) => {
        await Promise.all(["messages", "chats", "boards", "cards", "links", "notifications", "cursors"].map((name) => tx.table(name).clear()));
      });
    this.version(7).stores({
      accounts: "id",
      messages: "key,accountId,[accountId+time],chatId,*category,[accountId+chatId]",
      chats: "key,accountId",
      boards: "key,accountId",
      cards: "key,accountId,[accountId+boardId]",
      notifications: "key,accountId,[accountId+time]",
      cursors: "key,accountId",
      links: "key,accountId",
      usage: "key,accountId",
      rememberedAuth: "accountId",
      plannerTasks: "key,accountId,[accountId+updatedAt]",
      promptTemplates: "key,accountId,[accountId+updatedAt]",
      kaitenCompletions: "key,accountId,[accountId+completedAt]",
      plannerReportSettings: "key,accountId",
    });
  }
}
export const db = new Database();
export const key = (accountId: string, id: string | number) =>
  accountId + ":" + id;
export async function removeAccount(id: string) {
  await db.transaction("rw", db.tables, async () => {
    for (const t of db.tables) {
      if (t.name === "accounts") await t.delete(id);
      else await t.where("accountId").equals(id).delete();
    }
  });
}
