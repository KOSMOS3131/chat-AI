import { origin } from "./index";
const authOrigin = "https://oauth.yandex.ru";
export const yandexClientId = "9a57320cc32042b0b2268dc6bbddd0f9";
const base64url = (value: Uint8Array) =>
  btoa(String.fromCharCode(...value))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
type Pending = { clientId: string; verifier: string; expires: number };
export type DeviceAuthorization = {
  deviceCode: string;
  userCode: string;
  verificationUrl: string;
  interval: number;
  expiresAt: number;
};
export async function beginDeviceAuthorization(clientId: string) {
  const trimmedId = clientId.trim();
  if (!trimmedId) throw Error("Введите ClientID приложения Яндекса");
  if (
    !(await chrome.permissions.request({
      origins: [authOrigin + "/*", origin + "/*"],
    }))
  )
    throw Error("Разрешение на подключение Яндекса не предоставлено");
  const response = await fetch(authOrigin + "/device/code", {
    method: "POST",
    credentials: "omit",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: trimmedId,
      scope: "telemost-api:chats.read",
    }),
    signal: AbortSignal.timeout(30000),
  });
  const result = (await response.json()) as {
    device_code?: string;
    user_code?: string;
    verification_url?: string;
    interval?: number;
    expires_in?: number;
    error?: string;
    error_description?: string;
  };
  if (!response.ok || !result.device_code || !result.user_code)
    throw Error(result.error_description || result.error || `OAuth: HTTP ${response.status}`);
  let verificationUrl: URL;
  try {
    verificationUrl = new URL(result.verification_url || "");
  } catch {
    throw Error("Яндекс вернул некорректный адрес авторизации");
  }
  if (
    ![authOrigin, "https://oauth.yandex.com", "https://ya.ru"].includes(
      verificationUrl.origin,
    ) ||
    verificationUrl.username ||
    verificationUrl.password ||
    verificationUrl.pathname.replace(/\/+$/, "") !== "/device"
  )
    throw Error("Яндекс вернул неизвестный адрес авторизации");
  return {
    clientId: trimmedId,
    authorization: {
      deviceCode: result.device_code,
      userCode: result.user_code,
      verificationUrl: verificationUrl.href,
      interval: Math.max(1, result.interval || 5),
      expiresAt: Date.now() + (result.expires_in || 300) * 1000,
    } satisfies DeviceAuthorization,
  };
}
export async function waitForDeviceAuthorization(
  clientId: string,
  authorization: DeviceAuthorization,
) {
  let interval = authorization.interval * 1000;
  while (Date.now() < authorization.expiresAt) {
    await new Promise((resolve) => setTimeout(resolve, interval));
    const response = await fetch(authOrigin + "/token", {
      method: "POST",
      credentials: "omit",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "device_code",
        code: authorization.deviceCode,
        client_id: clientId,
      }),
      signal: AbortSignal.timeout(30000),
    });
    const result = (await response.json()) as {
      access_token?: string;
      expires_in?: number;
      error?: string;
      error_description?: string;
    };
    if (response.ok && result.access_token)
      return {
        token: result.access_token,
        expires: Date.now() + (result.expires_in || 0) * 1000,
      };
    if (result.error === "authorization_pending") continue;
    if (result.error === "slow_down") {
      interval += 5000;
      continue;
    }
    if (result.error === "access_denied")
      throw Error("Вы отменили доступ к Яндекс Телемосту");
    if (result.error === "expired_token")
      throw Error("Код авторизации истёк. Начните подключение заново");
    throw Error(result.error_description || result.error || `OAuth: HTTP ${response.status}`);
  }
  throw Error("Время ожидания истекло. Начните подключение заново");
}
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
