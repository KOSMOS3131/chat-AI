import { db, key } from "./index";
import { newAccount } from "../types";
import { classify } from "../monitoring/classify";
export async function demo() {
  const old = await db.accounts.filter((a) => a.demo).first();
  if (old) return old.id;
  const a = newAccount("Демонстрационный профиль", true);
  a.profile.name = "Алексей";
  a.profile.login = "alex";
  a.profile.yandexId = "me";
  a.profile.keywords = "VPN, сервер";
  a.enabled = true;
  const now = Date.now();
  const records = [
    [
      "Анна Волкова",
      "IT-поддержка",
      "@alex, проверь доступность VPN до конца дня, пожалуйста.",
    ],
    [
      "Дмитрий Орлов",
      "Проект Альфа",
      "Алексей, когда будет готов отчёт по миграции?",
    ],
    [
      "Мария Соколова",
      "IT-поддержка",
      "Сервер базы данных недоступен. Нужна проверка.",
    ],
    ["Алексей", "Проект Альфа", "Подготовлю список рисков к встрече."],
    ["Иван Петров", "Общий чат", "Коллеги, обновили документацию проекта."],
    ["Ольга Миронова", "Проект Альфа", "@alex, нужно согласовать план релиза."],
  ];
  await db.accounts.add(a);
  await db.messages.bulkAdd(
    records.map(([author, chat, text], i) => ({
      key: key(a.id, i),
      accountId: a.id,
      id: String(i),
      chatId: chat,
      chatName: chat,
      author,
      authorId: author === "Алексей" ? "me" : author,
      text,
      time: now - i * 3600000,
      resolved: false,
      own: author === "Алексей",
      ...classify(text, a.profile, author === "Алексей", false),
    })),
  );
  await db.boards.add({
    key: key(a.id, 1),
    accountId: a.id,
    id: 1,
    name: "IT-поддержка",
    columns: [
      { id: 1, name: "В работе" },
      { id: 2, name: "Готово" },
    ],
  });
  await db.cards.bulkAdd(
    [
      "Обновить конфигурацию VPN",
      "Проверить резервное копирование",
      "Подготовить отчёт по миграции",
    ].map((title, i) => ({
      key: key(a.id, i + 1),
      accountId: a.id,
      id: i + 1,
      title,
      description: "Демонстрационная задача",
      boardId: 1,
      columnId: 1,
      due: new Date(now + (i - 1) * 86400000).toISOString(),
      done: false,
      blocked: i === 0,
      priority: 1,
    })),
  );
  return a.id;
}
