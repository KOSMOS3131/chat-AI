import type { Message, Card } from "../types";
import { desktop } from "../platform";
import { save } from "@tauri-apps/plugin-dialog";
import { writeTextFile } from "@tauri-apps/plugin-fs";
export function report(
  messages: Message[],
  cards: Card[],
  days: number,
  kind = "all",
) {
  const from = Date.now() - days * 86400000;
  const category = [
    "questions",
    "assignments",
    "commitments",
    "incidents",
  ].includes(kind);
  const selectedMessages = messages.filter(
    (m) =>
      m.time >= from &&
      (!category || (m.category.includes(kind as never) && !m.resolved)),
  );
  const selectedCards = cards.filter(
    (c) =>
      kind !== "overdue" ||
      (!c.done && c.due && Date.parse(c.due) < Date.now()),
  );
  const includedMessages = selectedMessages.filter(
    () => !["kaiten", "overdue"].includes(kind),
  );
  const includedCards = selectedCards.filter(
    () => !category && kind !== "messages",
  );
  if (kind === "all") {
    const groups = new Map<string, Message[]>();
    for (const message of includedMessages) {
      const group = groups.get(message.chatName) ?? [];
      group.push(message);
      groups.set(message.chatName, group);
    }
    const rows = [
      ["Чат", "Сообщений", "Открыто", "Вопросы", "Поручения", "Обещания", "Инциденты"],
      ...[...groups.entries()].sort((a, b) => b[1].length - a[1].length).map(([name, items]) => [
        name,
        String(items.length),
        String(items.filter((m) => !m.resolved).length),
        String(items.filter((m) => m.category.includes("questions") && !m.resolved).length),
        String(items.filter((m) => m.category.includes("assignments") && !m.resolved).length),
        String(items.filter((m) => m.category.includes("commitments") && !m.resolved).length),
        String(items.filter((m) => m.category.includes("incidents") && !m.resolved).length),
      ]),
      ["ИТОГО", String(includedMessages.length), String(includedMessages.filter((m) => !m.resolved).length),
        ...["questions", "assignments", "commitments", "incidents"].map((c) => String(includedMessages.filter((m) => m.category.includes(c as never) && !m.resolved).length))],
      ["Kaiten: карточки на текущий момент", String(includedCards.length),
        String(includedCards.filter((c) => !c.done).length), "", "", "", ""],
    ];
    return rows;
  }
  return [
    ["Тип", "Время / ID", "Источник", "Статус", "Текст"],
    ...includedMessages.map((m) => [
      m.category.find((c) => ["questions", "assignments", "commitments", "incidents"].includes(c)) ?? "Сообщение",
      `${new Date(m.time).toLocaleString("ru-RU")} / ${m.id}`,
      m.chatName,
      m.resolved ? "Закрыто" : "Открыто",
      m.text.replace(/\s+/g, " ").slice(0, 180),
    ]),
    ...includedCards.map((c) => [
      "Kaiten", String(c.id), "Доска " + c.boardId,
      c.done ? "Готово" : "Открыто", c.title,
    ]),
  ];
}
export function csv(rows: string[][]) {
  return rows
    .map((r) =>
      r
        .map(
          (v) =>
            '"' +
            (/^[=+\-@\t\r]/.test(v) ? "'" + v : v).replaceAll('"', '""') +
            '"',
        )
        .join(","),
    )
    .join("\r\n");
}
export function markdown(rows: string[][]) {
  return rows
    .map(
      (r, i) =>
        "| " +
        r
          .map((v) => v.replaceAll("|", "\\|").replaceAll("\n", " "))
          .join(" | ") +
        " |" +
        (i === 0 ? "\n| " + r.map(() => "---").join(" | ") + " |" : ""),
    )
    .join("\n");
}
export async function download(name: string, data: string) {
  if (desktop) {
    const path = await save({ defaultPath: name });
    if (path) await writeTextFile(path, data);
    return;
  }
  const url = URL.createObjectURL(
    new Blob([data], { type: "text/plain;charset=utf-8" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
