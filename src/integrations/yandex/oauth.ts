import { origin } from "./index";
const authOrigin = "https://oauth.yandex.ru";
const base64url = (value: Uint8Array) =>
  btoa(String.fromCharCode(...value))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
type Pending = { clientId: string; verifier: string; expires: number };
export async function beginOAuth(accountId: string, clientId: string) {
  if (!clientId.trim()) throw Error("Введите ClientID вашего приложения");
  if (
    !(await chrome.permissions.request({
      origins: [authOrigin + "/*", origin + "/*"],
    }))
  )
    throw Error("Разрешение не предоставлено");
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = base64url(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)),
    ),
  );
  await chrome.storage.session.set({
    ["pkce:" + accountId]: {
      clientId: clientId.trim(),
      verifier,
      expires: Date.now() + 600000,
    },
  });
  const params = new URLSearchParams({
    response_type: "code",
    client_id: clientId.trim(),
    redirect_uri: authOrigin + "/verification_code",
    scope: "telemost-api:chats.read",
    force_confirm: "yes",
    code_challenge: challenge,
    code_challenge_method: "S256",
  });
  await chrome.tabs.create({ url: authOrigin + "/authorize?" + params });
}
export async function finishOAuth(accountId: string, code: string) {
  const slot = "pkce:" + accountId;
  const pending = (await chrome.storage.session.get(slot))[slot] as
    Pending | undefined;
  if (!pending || pending.expires < Date.now())
    throw Error("Начните авторизацию заново");
  const response = await fetch(authOrigin + "/token", {
    method: "POST",
    credentials: "omit",
    redirect: "error",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code: code.trim(),
      client_id: pending.clientId,
      code_verifier: pending.verifier,
    }),
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) throw Error("OAuth: HTTP " + response.status);
  const result = (await response.json()) as {
    access_token: string;
    expires_in: number;
  };
  if (!result.access_token) throw Error("Токен не получен");
  await chrome.storage.session.remove(slot);
  return {
    token: result.access_token,
    expires: Date.now() + result.expires_in * 1000,
  };
}
