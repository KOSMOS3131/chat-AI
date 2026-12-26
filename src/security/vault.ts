import { platformStorage } from "../platform";
import type { SecretKind } from "./index";
import { secret, setSecret, clearSecrets, yandexAuthorization } from "./index";
const prefix = (id: string) => "vault:" + id;
const bytes = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const encode = (b: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(b)));
async function derive(password: string, salt: Uint8Array<ArrayBuffer>) {
  const material = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations: 600000, hash: "SHA-256" },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}
const kinds: SecretKind[] = ["yandex", "kaiten", "ai"];
export async function saveVault(id: string, password: string) {
  if (password.length < 12)
    throw Error("Пароль должен содержать минимум 12 символов");
  const data: Partial<
    Record<SecretKind | "aiOrigin" | "yandexExpiry", string>
  > = {};
  const origin = (await platformStorage.session.get("ai-origin:" + id))[
    "ai-origin:" + id
  ];
  if (typeof origin === "string") data.aiOrigin = origin;
  const expiry = (await yandexAuthorization(id))?.expires;
  if (typeof expiry === "number") data.yandexExpiry = String(expiry);
  for (const k of kinds) {
    const value = await secret(id, k);
    if (value) data[k] = value;
  }
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await derive(password, salt);
  const cipher = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: new TextEncoder().encode(id) },
    key,
    new TextEncoder().encode(JSON.stringify(data)),
  );
  await platformStorage.local.set({
    [prefix(id)]: {
      salt: encode(salt),
      iv: encode(iv),
      cipher: encode(cipher),
    },
  });
}
export async function unlockVault(id: string, password: string) {
  const entry = (await platformStorage.local.get(prefix(id)))[prefix(id)] as
    | { salt: string; iv: string; cipher: string; excluded?: SecretKind[] }
    | undefined;
  if (!entry) throw Error("Хранилище не найдено");
  try {
    const key = await derive(password, bytes(entry.salt));
    const plain = await crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: bytes(entry.iv),
        additionalData: new TextEncoder().encode(id),
      },
      key,
      bytes(entry.cipher),
    );
    const data = JSON.parse(new TextDecoder().decode(plain)) as Partial<
      Record<SecretKind | "aiOrigin" | "yandexExpiry", string>
    >;
    if (data.aiOrigin)
      await platformStorage.session.set({ ["ai-origin:" + id]: data.aiOrigin });
    for (const k of kinds) {
      if (data[k] && !entry.excluded?.includes(k))
        await setSecret(
          id,
          k,
          data[k]!,
          k === "yandex" ? Number(data.yandexExpiry || 0) : 0,
        );
    }
  } catch {
    throw Error("Неверный пароль или повреждённое хранилище");
  }
}
export async function excludeVaultSecret(id: string, kind: SecretKind) {
  const entry = (await platformStorage.local.get(prefix(id)))[prefix(id)] as
    | { salt: string; iv: string; cipher: string; excluded?: SecretKind[] }
    | undefined;
  if (entry)
    await platformStorage.local.set({
      [prefix(id)]: {
        ...entry,
        excluded: [...new Set([...(entry.excluded || []), kind])],
      },
    });
}
export async function deleteVault(id: string) {
  await platformStorage.local.remove(prefix(id));
  await clearSecrets(id);
}
