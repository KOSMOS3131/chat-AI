import { db, removeAccount } from "../database";
import { sync, tick, awaitSync } from "../monitoring/sync";
import { deleteVault } from "../security/vault";
import { badge } from "../notifications";
const alarm = "monitor";
async function start() {
  if (!(await chrome.alarms.get(alarm)))
    await chrome.alarms.create(alarm, { periodInMinutes: 1 });
  await tick();
}
const selectionActions = {
  "selection-analyze": "Проанализировать выделенный текст",
  "selection-reply": "Подготовить ответ",
  "selection-card": "Подготовить карточку Kaiten",
} as const;
chrome.runtime.onInstalled.addListener(() => {
  void start();
  void chrome.contextMenus.removeAll().then(() => {
    for (const [id, title] of Object.entries(selectionActions))
      chrome.contextMenus.create({ id, title, contexts: ["selection"] });
  });
});
chrome.contextMenus.onClicked.addListener((info) => {
  if (typeof info.menuItemId !== "string" || !(info.menuItemId in selectionActions) || !info.selectionText?.trim()) return;
  const requestId = crypto.randomUUID();
  const storageKey = "selection:" + requestId;
  void (async () => {
    await chrome.storage.session.set({ [storageKey]: {
      action: info.menuItemId,
      text: info.selectionText!.trim().slice(0, 12000),
      expires: Date.now() + 300000,
    } });
    try {
      await chrome.tabs.create({ url: chrome.runtime.getURL("index.html?selection=" + requestId) });
    } catch { await chrome.storage.session.remove(storageKey); }
  })().catch(() => undefined);
});
chrome.runtime.onStartup.addListener(() => void start());
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === alarm) {
    void tick();
    void chrome.storage.session.get(null).then((values) => {
      const expired = Object.keys(values).filter((key) => key.startsWith("selection:") && Number((values[key] as { expires?: number })?.expires) < Date.now());
      if (expired.length) return chrome.storage.session.remove(expired);
    });
  }
});
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (
    sender.id !== chrome.runtime.id ||
    !["sync", "delete-account"].includes(message.type)
  )
    return;
  void (async () => {
    const a = await db.accounts.get(message.accountId);
    if (message.type === "delete-account" && a) {
      await db.accounts.update(a.id, { enabled: false });
      await awaitSync(a.id);
      await deleteVault(a.id);
      await removeAccount(a.id);
      await badge();
      reply({ ok: true });
      return;
    }
    if (a) await sync(a, true);
    reply({ ok: true });
  })().catch(() => reply({ ok: false }));
  return true;
});
chrome.notifications.onClicked.addListener(
  () => void chrome.tabs.create({ url: chrome.runtime.getURL("index.html?page=notifications") }),
);
