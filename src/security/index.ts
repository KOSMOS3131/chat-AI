export type SecretKind = "yandex" | "kaiten" | "ai";
const slot = (id: string, kind: SecretKind) => "secret:" + id + ":" + kind;
export async function secret(id: string, kind: SecretKind) {
  return (await chrome.storage.session.get(slot(id, kind)))[slot(id, kind)] as
    string | undefined;
}
export async function setSecret(id: string, kind: SecretKind, value: string) {
  await chrome.storage.session.set({ [slot(id, kind)]: value });
}
export async function clearSecrets(id: string) {
  await chrome.storage.session.remove([
    ...["yandex", "kaiten", "ai"].map((k) => slot(id, k as SecretKind)),
    "ai-origin:" + id,
    "pkce:" + id,
    "yandex-expiry:" + id,
  ]);
}
export function endpoint(value: string) {
  const url = new URL(value);
  if (
    url.username ||
    url.password ||
    url.hash ||
    url.search ||
    !(
      url.protocol === "https:" ||
      (url.protocol === "http:" &&
        ["localhost", "127.0.0.1"].includes(url.hostname))
    )
  )
    throw Error("Требуется HTTPS или локальный HTTP");
  return url;
}
export async function grant(value: string) {
  const url = endpoint(value);
  if (
    !(await chrome.permissions.request({
      origins: [url.protocol + "//" + url.hostname + "/*"],
    }))
  )
    throw Error("Разрешение не предоставлено");
}
