import { platformFetch } from "../platform";
export class ApiError extends Error {
  constructor(
    public status: number,
    public retry: number = 0,
  ) {
    super("HTTP " + status);
  }
}

const MAX_IN_FLIGHT_PER_ORIGIN = 4;
// Telemost does not publish an RPS quota, so keep its requests at 10 per
// second. Kaiten documents a 50 per second limit; pace at that ceiling.
function minRequestSpacing(origin: string) {
  return origin === "https://cloud-api.yandex.net" ? 100 : 20;
}
const originState = new Map<
  string,
  {
    inFlight: number;
    waiters: Array<() => void>;
    blockedUntil: number;
    nextRequestAt: number;
  }
>();

function stateFor(origin: string) {
  let state = originState.get(origin);
  if (!state) {
    state = { inFlight: 0, waiters: [], blockedUntil: 0, nextRequestAt: 0 };
    originState.set(origin, state);
  }
  return state;
}

function wait(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

async function acquire(origin: string) {
  const state = stateFor(origin);
  while (state.inFlight >= MAX_IN_FLIGHT_PER_ORIGIN) {
    await new Promise<void>((resolve) => state.waiters.push(resolve));
  }
  state.inFlight++;
  const startAt = Math.max(Date.now(), state.blockedUntil, state.nextRequestAt);
  state.nextRequestAt = startAt + minRequestSpacing(origin);
  const delay = startAt - Date.now();
  if (delay > 0) await wait(delay);
  return () => {
    state.inFlight--;
    state.waiters.shift()?.();
  };
}

function retryDelay(response: Response) {
  const retryAfter = response.headers.get("Retry-After");
  if (retryAfter) {
    const seconds = Number(retryAfter);
    if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
    const date = Date.parse(retryAfter);
    if (Number.isFinite(date)) return Math.max(0, date - Date.now());
  }
  const reset = Number(response.headers.get("X-RateLimit-Reset"));
  if (Number.isFinite(reset) && reset > 0) {
    const resetAt = reset < 1e12 ? reset * 1000 : reset;
    return Math.max(0, resetAt - Date.now());
  }
  return 30_000;
}
export async function request<T>(
  url: string,
  token: string,
  scheme = "Bearer",
  init: RequestInit = {},
  timeout = 30,
): Promise<T> {
  const origin = new URL(url).origin;
  const release = await acquire(origin);
  let response: Response;
  try {
    response = await platformFetch(url, {
      ...init,
      redirect: "error",
      credentials: "omit",
      signal: AbortSignal.timeout(timeout * 1000),
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        Authorization: scheme + " " + token,
        ...init.headers,
      },
    });
  } catch (error) {
    release();
    throw error;
  }
  if (!response.ok) {
    const retry = response.status === 429 ? retryDelay(response) : 0;
    if (retry) stateFor(origin).blockedUntil = Math.max(
      stateFor(origin).blockedUntil,
      Date.now() + retry,
    );
    release();
    throw new ApiError(response.status, retry / 1000);
  }
  release();
  return response.json() as Promise<T>;
}
