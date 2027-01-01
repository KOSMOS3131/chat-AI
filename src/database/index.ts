import Dexie, { type Table } from "dexie";
import type {
  Account,
  Board,
  Card,
  PlannerTask,
  Notice,
  Cursor,
  KaitenCompletion,
  PlannerTimeEntry,
  PlannerBotSettings,
  PlannerBotRun,
} from "../types";
export interface EncryptedAuthorization {
  iv: Uint8Array<ArrayBuffer>;
  cipher: ArrayBuffer;
}
export interface RememberedAuthorization {
  accountId: string;
  key: CryptoKey;
  kaiten?: EncryptedAuthorization;
  ai?: EncryptedAuthorization;
}
class Database extends Dexie {
  accounts!: Table<Account, string>;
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
  plannerTimeEntries!: Table<PlannerTimeEntry, string>;
  plannerBotSettings!: Table<PlannerBotSettings, string>;
  plannerBotRuns!: Table<PlannerBotRun, string>;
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
    this.version(4).stores({
      plannerTasks: "key,accountId,[accountId+updatedAt]",
    });
    this.version(5).stores({
      promptTemplates: "key,accountId,[accountId+updatedAt]",
    });
    this.version(6)
      .stores({})
      .upgrade(async (tx) => {
        await Promise.all(
          [
            "messages",
            "chats",
            "boards",
            "cards",
            "links",
            "notifications",
            "cursors",
          ].map((name) => tx.table(name).clear()),
        );
      });
    this.version(7).stores({
      accounts: "id",
      messages:
        "key,accountId,[accountId+time],chatId,*category,[accountId+chatId]",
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
    this.version(8)
      .stores({
        messages: null,
        chats: null,
        links: null,
        usage: null,
        promptTemplates: null,
        plannerReportSettings: null,
        plannerTimeEntries:
          "key,accountId,taskKey,[accountId+taskKey+startedAt]",
      })
      .upgrade(async (tx) => {
        await tx
          .table("accounts")
          .toCollection()
          .modify((account) => {
            const legacy = account as Record<string, unknown>;
            delete legacy.yandex;
            delete legacy.includePrivateChats;
            delete legacy.chatIds;
            delete legacy.setupCompleted;
            const ai = legacy.ai as Record<string, unknown> | undefined;
            if (
              ai &&
              (ai.provider === "yandex" ||
                String(ai.endpoint || "").toLowerCase().includes("yandex."))
            ) {
              legacy.purgeLegacyYandexAi = true;
              ai.provider = "local";
              ai.endpoint = "";
              ai.model = "";
              ai.consent = false;
              delete ai.inputPrice;
              delete ai.outputPrice;
            }
            const profile = legacy.profile as
              Record<string, unknown> | undefined;
            if (profile) {
              for (const field of [
                "yandexId",
                "login",
                "aliases",
                "keywords",
                "role",
                "department",
                "projects",
                "systems",
              ])
                delete profile[field];
            }
          });
        await tx
          .table("rememberedAuth")
          .toCollection()
          .modify((record) => {
            delete (record as Record<string, unknown>).yandex;
          });
        const oldCursors = await tx.table("cursors").toArray();
        await tx
          .table("cursors")
          .bulkDelete(
            oldCursors
              .filter(
                (cursor) =>
                  cursor.service === "Телемост" ||
                  cursor.service.startsWith("chat:"),
              )
              .map((cursor) => cursor.key),
          );
        await tx.table("notifications").clear();
      });
    this.version(9)
      .stores({
        plannerBotSettings: "key,accountId",
        plannerBotRuns: "key,accountId,[accountId+time],[accountId+botId+time]",
      })
      .upgrade(async (tx) => {
        const tasks = await tx.table("plannerTasks").toArray();
        const messageTasks = tasks
          .filter((task) => !!task.sourceMessageKey)
          .map((task) => task.key);
        if (messageTasks.length) {
          await tx
            .table("plannerTimeEntries")
            .where("taskKey")
            .anyOf(messageTasks)
            .delete();
          await tx.table("plannerTasks").bulkDelete(messageTasks);
        }
      });
    this.version(10).stores({ usage: "key,accountId" });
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
