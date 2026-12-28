import type { Message, Profile, Category } from "../types";
const escape = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function hasDirectMention(text: string, profile: Profile): boolean {
  const names = [
    profile.login,
    profile.name,
    [profile.name, profile.surname].filter(Boolean).join(" "),
    profile.aliases,
  ]
    .flatMap((value) => value.split(","))
    .map((value) => value.trim().replace(/^@/, ""))
    .filter(Boolean);
  return names.some((name) =>
    new RegExp(
      "(^|[^\\p{L}\\p{N}_.+@-])@" +
        escape(name) +
        "(?=$|[^\\p{L}\\p{N}_.@-]|\\.(?![\\p{L}\\p{N}_-]))",
      "iu",
    ).test(text),
  );
}

export function classify(
  text: string,
  profile: Profile,
  own: boolean,
  privateChat: boolean,
  replyToOwn = false,
): Pick<Message, "category" | "confidence" | "reason"> {
  const parts: Category[] = ["messages"];
  const lower = text.toLocaleLowerCase("ru");
  const words = [
    profile.name,
    profile.surname,
    profile.login,
    profile.aliases,
    profile.role,
    profile.department,
  ]
    .flatMap((x) => x.split(","))
    .map((x) => x.trim().toLowerCase())
    .filter(Boolean);
  const named = words.some((w) =>
    new RegExp(
      "(^|[^\\p{L}\\p{N}_])" + escape(w) + "($|[^\\p{L}\\p{N}_])",
      "u",
    ).test(lower),
  );
  const direct = hasDirectMention(text, profile);
  const namedAddress = words.some((w) =>
    new RegExp("(^|[^\\p{L}\\p{N}_])" + escape(w) + "\\s*[,!:]", "u").test(
      lower,
    ),
  );
  const addressed =
    !own && (privateChat || replyToOwn || direct || namedAddress);
  if (!own && (addressed || named)) parts.push("mentions");
  if (addressed && /\?|когда|почему|подскажите/.test(lower))
    parts.push("questions");
  if (
    addressed &&
    /сделай|проверь|прошу|нужно|подготовь|исправь|поручаю/.test(lower)
  )
    parts.push("assignments");
  if (own && /сделаю|проверю|подготовлю|обещаю|возьму|исправлю/.test(lower))
    parts.push("commitments");
  if (
    addressed &&
    (/авария|инцидент|недоступен|не работает|сбой/.test(lower) ||
      [profile.keywords, profile.projects, profile.systems]
        .join(",")
        .split(",")
        .some((w) => w.trim() && lower.includes(w.trim().toLowerCase())))
  )
    parts.push("incidents");
  return {
    category: parts,
    confidence: direct || privateChat || replyToOwn ? 1 : named ? 0.65 : 0.5,
    reason: direct
      ? "Прямое @-упоминание"
      : replyToOwn
        ? "Ответ на ваше сообщение"
        : privateChat
          ? "Личный чат"
          : named
            ? "Совпадение с профилем, требуется проверка"
            : "Локальное правило",
  };
}
