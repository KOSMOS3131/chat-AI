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
chrome.runtime.onInstalled.addListener(() => void start());
chrome.runtime.onStartup.addListener(() => void start());
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === alarm) void tick();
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
  () => void chrome.tabs.create({ url: chrome.runtime.getURL("index.html") }),
);
