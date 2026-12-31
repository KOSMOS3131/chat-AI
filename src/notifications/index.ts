import { desktop } from "../platform";
import { isPermissionGranted, requestPermission, sendNotification } from "@tauri-apps/plugin-notification";
import { db, key } from "../database";
import type { Account } from "../types";
export async function notify(
  a: Account,
  id: string,
  title: string,
  cardId?: number,
  allowOutsideWorkingHours = false,
) {
  const k = key(a.id, id);
  if (await db.notifications.get(k)) return;
  await db.notifications.add({
    key: k,
    accountId: a.id,
    title,
    time: Date.now(),
    read: false,
    source: id,
    cardId,
  });
  const options: Intl.DateTimeFormatOptions = {
    timeZone: a.profile.timezone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  };
  let time: string;
  try {
    time = new Intl.DateTimeFormat("en-GB", options).format(new Date());
  } catch {
    time = new Intl.DateTimeFormat("en-GB", {
      ...options,
      timeZone: undefined,
    }).format(new Date());
  }
  const quiet =
    a.quietStart < a.quietEnd
      ? time >= a.quietStart && time < a.quietEnd
      : time >= a.quietStart || time < a.quietEnd;
  const schedule = a.profile.schedule.match(
    /(\d{2}:\d{2})\s*[-–—]\s*(\d{2}:\d{2})/,
  );
  const working =
    !schedule ||
    (schedule[1] <= schedule[2]
      ? time >= schedule[1] && time < schedule[2]
      : time >= schedule[1] || time < schedule[2]);
  if (
    a.notifications &&
    !quiet &&
    (working || allowOutsideWorkingHours) &&
    (desktop || globalThis.chrome?.notifications)
  ) {
    if (desktop) {
      try {
        if (await isPermissionGranted() || (await requestPermission()) === "granted")
          sendNotification({ title: "AI Chat Manager", body: title });
      } catch { /* The in-app notification remains available. */ }
      return;
    }
    await chrome.notifications
      .create(k, {
        type: "basic",
        iconUrl: "icons/icon.png",
        title: "AI Chat Manager",
        message: title,
      })
      .catch(() => undefined);
  }
}
export async function badge() {
  if (globalThis.chrome?.action) {
    const count = await db.notifications.filter((n) => !n.read).count();
    await chrome.action.setBadgeText({ text: count ? String(count) : "" });
    await chrome.action.setBadgeBackgroundColor({ color: "#6956db" });
  }
}
