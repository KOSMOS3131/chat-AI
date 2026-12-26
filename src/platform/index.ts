import { isTauri } from "@tauri-apps/api/core";
import { fetch as nativeFetch } from "@tauri-apps/plugin-http";
import { openUrl } from "@tauri-apps/plugin-opener";
import { confirm as nativeConfirm } from "@tauri-apps/plugin-dialog";

export const desktop = isTauri();
const session = new Map<string, unknown>();
const storagePrefix = "acm-desktop:";

function storage(area: "session" | "local") {
  return {
    async get(key: string): Promise<Record<string, unknown>> {
      if (!desktop) return chrome.storage[area].get(key);
      const raw =
        area === "local" ? localStorage.getItem(storagePrefix + key) : null;
      return {
        [key]:
          area === "session"
            ? session.get(key)
            : raw === null
              ? undefined
              : JSON.parse(raw),
      };
    },
    async set(values: Record<string, unknown>) {
      if (!desktop) return chrome.storage[area].set(values);
      for (const [key, value] of Object.entries(values)) {
        if (area === "session") session.set(key, value);
        else localStorage.setItem(storagePrefix + key, JSON.stringify(value));
      }
    },
    async remove(keys: string | string[]) {
      if (!desktop) return chrome.storage[area].remove(keys);
      for (const key of typeof keys === "string" ? [keys] : keys) {
        if (area === "session") session.delete(key);
        else localStorage.removeItem(storagePrefix + key);
      }
    },
  };
}

export const platformStorage = {
  session: storage("session"),
  local: storage("local"),
};

export async function confirmAction(message: string) {
  if (!desktop) return window.confirm(message);
  return nativeConfirm(message, { title: "AI Chat Manager", kind: "warning" });
}
const grantKey = (origin: string) => storagePrefix + "permission:" + origin;

export async function requestOrigins(origins: string[]) {
  if (!desktop) return chrome.permissions.request({ origins });
  const targets = origins.map(
    (origin) => new URL(origin.replace(/\/\*$/, "")).origin,
  );
  const missing = targets.filter(
    (origin) => localStorage.getItem(grantKey(origin)) !== "yes",
  );
  if (
    missing.length &&
    !(await confirmAction("Разрешить подключение к:\n" + missing.join("\n")))
  )
    return false;
  for (const origin of missing) localStorage.setItem(grantKey(origin), "yes");
  return true;
}

export async function platformFetch(
  url: string,
  init?: RequestInit,
): Promise<Response> {
  if (!desktop) return fetch(url, init);
  const target = new URL(url);
  if (
    target.username ||
    target.password ||
    localStorage.getItem(grantKey(target.origin)) !== "yes"
  )
    throw Error("Нет разрешения на подключение к сервису");
  return nativeFetch(url, { ...init, maxRedirections: 0 });
}

export async function openExternal(url: string) {
  if (desktop) await openUrl(url);
  else await chrome.tabs.create({ url });
}
