import { db, key } from "./index";
import { newAccount } from "../types";

export async function demo() {
  const existing = await db.accounts.filter((account) => account.demo).first();
  if (existing) return existing.id;
  const account = newAccount("Демо профиль", true);
  account.enabled = true;
  await db.accounts.add(account);
  await db.boards.add({
    key: key(account.id, 1),
    accountId: account.id,
    id: 1,
    name: "Команда",
    columns: [
      { id: 1, name: "В работе" },
      { id: 2, name: "Готово" },
    ],
  });
  const now = Date.now();
  await db.cards.bulkAdd(
    ["Проверить план работ", "Подготовить окружение", "Сверить результаты"].map(
      (title, index) => ({
        key: key(account.id, index + 1),
        accountId: account.id,
        id: index + 1,
        title,
        description: "Демонстрационная задача",
        boardId: 1,
        columnId: 1,
        due: new Date(now + (index - 1) * 86400000).toISOString(),
        done: false,
        state: 2,
        blocked: false,
        priority: 0,
        responsibleId: undefined,
        participantIds: [],
      }),
    ),
  );
  return account.id;
}
