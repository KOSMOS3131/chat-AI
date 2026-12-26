import Dexie, { type Table } from "dexie";
import type {
  Account,
  Message,
  Chat,
  Board,
  Card,
  Notice,
  Cursor,
} from "../types";
class Database extends Dexie {
  accounts!: Table<Account, string>;
  messages!: Table<Message, string>;
  chats!: Table<Chat, string>;
  boards!: Table<Board, string>;
  cards!: Table<Card, string>;
  notifications!: Table<Notice, string>;
  cursors!: Table<Cursor, string>;
  links!: Table<
    { key: string; accountId: string; cardId: number; state: string },
    string
  >;
  usage!: Table<
    { key: string; accountId: string; count: number; estimatedCost?: number },
    string
  >;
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
