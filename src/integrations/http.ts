import { platformFetch } from "../platform";
export class ApiError extends Error {
  constructor(
    public status: number,
    public retry: number = 0,
  ) {
    super("HTTP " + status);
  }
}
export async function request<T>(
  url: string,
  token: string,
  scheme = "Bearer",
  init: RequestInit = {},
  timeout = 30,
): Promise<T> {
  const response = await platformFetch(url, {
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
  if (!response.ok) {
    const retry = response.headers.get("Retry-After");
    throw new ApiError(
      response.status,
      retry
        ? Number(retry) || Math.max(0, (Date.parse(retry) - Date.now()) / 1000)
        : 0,
    );
  }
  return response.json() as Promise<T>;
}
