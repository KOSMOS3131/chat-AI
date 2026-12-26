import { platformStorage, requestOrigins, platformFetch } from "../../platform";
import { origin } from "./index";
const authOrigin = "https://oauth.yandex.ru";
export const yandexClientId = "9a57320cc32042b0b2268dc6bbddd0f9";
const base64url = (value: Uint8Array) =>
  btoa(String.fromCharCode(...value))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
type Pending = { clientId: string; verifier: string; url: string };
export async function pendingOAuthUrl(accountId: string): Promise<string> {
  const slot = "pkce:" + accountId;
  const pending = (await platformStorage.session.get(slot))[slot] as
    Pending | undefined;
  return pending?.url || "";
}
export async function beginOAuth(accountId: string, clientId: string) {
  if (!clientId.trim()) throw Error("Введите ClientID вашего приложения");
  if (
    !(await requestOrigins([authOrigin + "/*", origin + "/*"]))
  )
    throw Error("Разрешение не предоставлено");
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = base64url(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)),
    ),
  );
  const params = new URLSearchParams({
    response_type: "code",
    client_id: clientId.trim(),
    redirect_uri: authOrigin + "/verification_code",
    scope: "telemost-api:chats.read",
    force_confirm: "yes",
    code_challenge: challenge,
    code_challenge_method: "S256",
  });
  const url = authOrigin + "/authorize?" + params;
  await platformStorage.session.set({
    ["pkce:" + accountId]: {
      clientId: clientId.trim(),
      verifier,
      url,
    } satisfies Pending,
  });
  return url;
}
export async function finishOAuth(accountId: string, code: string) {
  const slot = "pkce:" + accountId;
  const pending = (await platformStorage.session.get(slot))[slot] as
    Pending | undefined;
  if (!pending) throw Error("Начните авторизацию заново");
  if (!code.trim()) throw Error("Введите код подтверждения от Яндекса");
  const response = await platformFetch(authOrigin + "/token", {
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
  const result = (await response.json()) as {
    access_token?: string;
    expires_in?: number;
    error?: string;
    error_description?: string;
  };
  if (!response.ok)
    throw Error(
      result.error_description ||
        result.error ||
        `OAuth: HTTP ${response.status}`,
    );
  if (!result.access_token) throw Error("Токен не получен");
  await platformStorage.session.remove(slot);
  return {
    token: result.access_token,
    expires: result.expires_in ? Date.now() + result.expires_in * 1000 : 0,
  };
}
