import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => true }));
vi.mock("@tauri-apps/plugin-http", () => ({ fetch: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ confirm: vi.fn() }));

import { fetch as nativeFetch } from "@tauri-apps/plugin-http";
import { confirm } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  openExternal,
  platformFetch,
  platformStorage,
  requestOrigins,
} from "../src/platform";

const persisted = new Map<string, string>();

beforeEach(() => {
  persisted.clear();
  vi.clearAllMocks();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => persisted.get(key) ?? null,
    setItem: (key: string, value: string) => persisted.set(key, value),
    removeItem: (key: string) => persisted.delete(key),
  });
});

afterEach(() => vi.unstubAllGlobals());

describe("Desktop runtime", () => {
  it("opens Kaiten card links through the system browser", async () => {
    const url = "https://company.kaiten.ru/space/12/boards/card/34";
    await openExternal(url);
    expect(openUrl).toHaveBeenCalledWith(url);
  });
  it("keeps session secrets in memory and persists encrypted vault entries", async () => {
    await platformStorage.session.set({ "secret:test": "fixture" });
    expect(await platformStorage.session.get("secret:test")).toEqual({
      "secret:test": "fixture",
    });
    expect(persisted.size).toBe(0);
    await platformStorage.local.set({ vault: { cipher: "fixture" } });
    expect(await platformStorage.local.get("vault")).toEqual({
      vault: { cipher: "fixture" },
    });
    await platformStorage.session.remove("secret:test");
    await platformStorage.local.remove("vault");
    expect(
      (await platformStorage.session.get("secret:test"))["secret:test"],
    ).toBeUndefined();
    expect(persisted.size).toBe(0);
  });

  it("requires the exact approved origin before sending an API request", async () => {
    const url = "http://localhost:11434/api/tags";
    await expect(platformFetch(url)).rejects.toThrow();
    vi.mocked(confirm).mockResolvedValueOnce(false);
    expect(await requestOrigins(["http://localhost:11434/*"])).toBe(false);
    await expect(platformFetch(url)).rejects.toThrow();
    vi.mocked(confirm).mockResolvedValueOnce(true);
    expect(await requestOrigins(["http://localhost:11434/*"])).toBe(true);
    expect(await requestOrigins(["http://localhost:11434/*"])).toBe(true);
    expect(confirm).toHaveBeenCalledTimes(2);
    await platformFetch(url);
    expect(nativeFetch).toHaveBeenCalledWith(url, { maxRedirections: 0 });
    await expect(
      platformFetch("http://localhost:11435/api/tags"),
    ).rejects.toThrow();
    expect(nativeFetch).toHaveBeenCalledTimes(1);
  });
});
