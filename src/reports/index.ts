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
  return [
    ["Тип", "ID", "Источник", "Статус"],
    ...selectedMessages
      .filter(() => !["kaiten", "overdue"].includes(kind))
      .map((m) => [
        "Сообщение",
        m.id,
        m.chatName,
        m.resolved ? "Закрыто" : "Открыто",
      ]),
    ...selectedCards
      .filter(() => !category && kind !== "messages")
      .map((c) => [
        "Kaiten",
        String(c.id),
        "Доска " + c.boardId,
        c.done ? "Готово" : "Открыто",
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
