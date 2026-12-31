import Dexie from "dexie";
import { db, type RememberedAuthorization } from "../database";
import { desktop, platformStorage, requestOrigins } from "../platform";

export type SecretKind = "kaiten" | "ai";
type Authorization = { token: string };
const slot = (id: string, kind: SecretKind) => "secret:" + id + ":" + kind;
const legacyTelemostKeys = (id: string) => [
  "secret:" + id + ":yandex",
  "yandex-expiry:" + id,
  "pkce:" + id,
];
const encoder = new TextEncoder();

async function seal(record: RememberedAuthorization, token: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt(
    {
      name: "AES-GCM",
      iv,
      additionalData: encoder.encode(slot(record.accountId, "kaiten")),
    },
    record.key,
    encoder.encode(JSON.stringify({ token })),
  );
  return { iv, cipher };
}
async function unseal(
  record: RememberedAuthorization,
): Promise<Authorization | undefined> {
  if (!record.kaiten) return undefined;
  const plain = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: record.kaiten.iv,
      additionalData: encoder.encode(slot(record.accountId, "kaiten")),
    },
    record.key,
    record.kaiten.cipher,
  );
  return JSON.parse(new TextDecoder().decode(plain)) as Authorization;
}
export async function secret(id: string, kind: SecretKind) {
  const key = slot(id, kind);
  if (kind === "ai")
    return (await platformStorage.session.get(key))[key] as string | undefined;
  const record = await db.rememberedAuth.get(id);
  if (record?.kaiten) return (await unseal(record))?.token;
  return (await platformStorage.session.get(key))[key] as string | undefined;
}
export async function setSecret(id: string, kind: SecretKind, value: string) {
  const key = slot(id, kind);
  if (kind === "ai") {
    await platformStorage.session.set({ [key]: value });
    return;
  }
  await db.transaction("rw", db.rememberedAuth, async () => {
    const record = await db.rememberedAuth.get(id);
    if (record) {
      record.kaiten = await Dexie.waitFor(seal(record, value));
      await db.rememberedAuth.put(record);
    }
    await Dexie.waitFor(platformStorage.session.set({ [key]: value }));
  });
}
export async function setRememberAuthorization(id: string, enabled: boolean) {
  await db.transaction("rw", db.rememberedAuth, async () => {
    const existing = await db.rememberedAuth.get(id);
    if (enabled === !!existing) return;
    if (enabled) {
      const key = await Dexie.waitFor(
        crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, [
          "encrypt",
          "decrypt",
        ]),
      );
      const record: RememberedAuthorization = { accountId: id, key };
      const tokenKey = slot(id, "kaiten");
      const token = (await platformStorage.session.get(tokenKey))[tokenKey];
      if (typeof token === "string")
        record.kaiten = await Dexie.waitFor(seal(record, token));
      await db.rememberedAuth.put(record);
    } else if (existing) {
      const authorization = await Dexie.waitFor(unseal(existing));
      if (authorization)
        await Dexie.waitFor(
          platformStorage.session.set({
            [slot(id, "kaiten")]: authorization.token,
          }),
        );
      await db.rememberedAuth.delete(id);
    }
  });
}
export async function clearServiceSecret(id: string, kind: "kaiten" | "ai") {
  if (kind === "ai") {
    await platformStorage.session.remove(slot(id, kind));
    return;
  }
  const record = await db.rememberedAuth.get(id);
  if (record) {
    delete record.kaiten;
    await db.rememberedAuth.put(record);
  }
  await platformStorage.session.remove(slot(id, kind));
}
export async function clearLegacyTelemostAuth(id: string) {
  await platformStorage.session.remove(legacyTelemostKeys(id));
  const record = await db.rememberedAuth.get(id);
  if (record && "yandex" in record) {
    delete (record as RememberedAuthorization & { yandex?: unknown }).yandex;
    await db.rememberedAuth.put(record);
  }
  const account = await db.accounts.get(id);
  if (account) {
    const legacy = account as typeof account & { purgeLegacyYandexAi?: boolean };
    if (legacy.purgeLegacyYandexAi) {
      await platformStorage.session.remove([slot(id, "ai"), "ai-origin:" + id]);
      delete legacy.purgeLegacyYandexAi;
      await db.accounts.put(account);
    }
  }
}
export async function clearSecrets(id: string) {
  await db.rememberedAuth.delete(id);
  await platformStorage.session.remove([
    ...Object.values({ kaiten: slot(id, "kaiten"), ai: slot(id, "ai") }),
    ...legacyTelemostKeys(id),
    "ai-origin:" + id,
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
    !(await requestOrigins([
      (desktop ? url.origin : url.protocol + "//" + url.hostname) + "/*",
    ]))
  )
    throw Error("Разрешение не предоставлено");
}
