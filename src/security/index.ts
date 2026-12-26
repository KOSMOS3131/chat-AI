import { desktop, platformStorage, requestOrigins } from "../platform";
import Dexie from "dexie";
import { db, type RememberedAuthorization } from "../database";

export type SecretKind = "yandex" | "kaiten" | "ai";
type ServiceKind = Exclude<SecretKind, "ai">;
type Authorization = { token: string; expires?: number };
const slot = (id: string, kind: SecretKind) => "secret:" + id + ":" + kind;
const expirySlot = (id: string) => "yandex-expiry:" + id;
const encoder = new TextEncoder();
async function sessionAuthorization(
  id: string,
  kind: ServiceKind,
): Promise<Authorization | undefined> {
  const token = (await platformStorage.session.get(slot(id, kind)))[
    slot(id, kind)
  ];
  if (typeof token !== "string") return undefined;
  const expires =
    kind === "yandex"
      ? (await platformStorage.session.get(expirySlot(id)))[expirySlot(id)]
      : undefined;
  return { token, expires: typeof expires === "number" ? expires : undefined };
}
async function seal(
  record: RememberedAuthorization,
  kind: ServiceKind,
  authorization: Authorization,
) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt(
    {
      name: "AES-GCM",
      iv,
      additionalData: encoder.encode(slot(record.accountId, kind)),
    },
    record.key,
    encoder.encode(JSON.stringify(authorization)),
  );
  return { iv, cipher };
}
async function unseal(
  record: RememberedAuthorization,
  kind: ServiceKind,
): Promise<Authorization | undefined> {
  const entry = record[kind];
  if (!entry) return undefined;
  const plain = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: entry.iv,
      additionalData: encoder.encode(slot(record.accountId, kind)),
    },
    record.key,
    entry.cipher,
  );
  return JSON.parse(new TextDecoder().decode(plain)) as Authorization;
}
async function serviceAuthorization(id: string, kind: ServiceKind) {
  const record = await db.rememberedAuth.get(id);
  return record ? unseal(record, kind) : sessionAuthorization(id, kind);
}
export function yandexAuthorization(id: string) {
  return serviceAuthorization(id, "yandex");
}
export async function secret(id: string, kind: SecretKind) {
  if (kind !== "ai") return (await serviceAuthorization(id, kind))?.token;
  return (await platformStorage.session.get(slot(id, kind)))[slot(id, kind)] as
    string | undefined;
}
export async function setSecret(
  id: string,
  kind: SecretKind,
  value: string,
  expires = 0,
) {
  if (kind === "ai") {
    await platformStorage.session.set({ [slot(id, kind)]: value });
    return;
  }
  await db.transaction("rw", db.rememberedAuth, async () => {
    const record = await db.rememberedAuth.get(id);
    if (record) {
      record[kind] = await Dexie.waitFor(
        seal(record, kind, { token: value, expires }),
      );
      await db.rememberedAuth.put(record);
    }
    await Dexie.waitFor(
      platformStorage.session.set({
        [slot(id, kind)]: value,
        ...(kind === "yandex" ? { [expirySlot(id)]: expires } : {}),
      }),
    );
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
      for (const kind of ["yandex", "kaiten"] as const) {
        const authorization = await Dexie.waitFor(
          sessionAuthorization(id, kind),
        );
        if (authorization)
          record[kind] = await Dexie.waitFor(seal(record, kind, authorization));
      }
      await db.rememberedAuth.put(record);
    } else if (existing) {
      for (const kind of ["yandex", "kaiten"] as const) {
        const authorization = await Dexie.waitFor(unseal(existing, kind));
        if (authorization)
          await Dexie.waitFor(
            platformStorage.session.set({
              [slot(id, kind)]: authorization.token,
              ...(kind === "yandex"
                ? { [expirySlot(id)]: authorization.expires ?? 0 }
                : {}),
            }),
          );
      }
      await db.rememberedAuth.delete(id);
    }
  });
}
export async function clearServiceSecret(id: string, kind: ServiceKind) {
  await db.transaction("rw", db.rememberedAuth, async () => {
    const record = await db.rememberedAuth.get(id);
    if (record) {
      delete record[kind];
      await db.rememberedAuth.put(record);
    }
    await Dexie.waitFor(
      platformStorage.session.remove([
        slot(id, kind),
        ...(kind === "yandex" ? [expirySlot(id), "pkce:" + id] : []),
      ]),
    );
  });
}
export async function clearSecrets(id: string) {
  await db.transaction("rw", db.rememberedAuth, async () => {
    await db.rememberedAuth.delete(id);
    await Dexie.waitFor(
      platformStorage.session.remove([
        ...["yandex", "kaiten", "ai"].map((k) => slot(id, k as SecretKind)),
        "ai-origin:" + id,
        "pkce:" + id,
        expirySlot(id),
      ]),
    );
  });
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
    !(await requestOrigins([(desktop ? url.origin : url.protocol + "//" + url.hostname) + "/*"]))
  )
    throw Error("Разрешение не предоставлено");
}
