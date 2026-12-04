export class HttpError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly url: string,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

const DEFAULT_TIMEOUT_MS = 12_000;

interface FetchJsonOptions {
  timeoutMs?: number;
  headers?: Record<string, string>;
  retries?: number;
  method?: "GET" | "POST";
  body?: unknown;
  revalidate?: number;
}

/** Fetch JSON with timeout and bounded retries for transient upstream failures. */
export async function fetchJson<T>(url: string, options: FetchJsonOptions = {}): Promise<T> {
  const { timeoutMs = DEFAULT_TIMEOUT_MS, headers = {}, retries = 2, method = "GET", body, revalidate } = options;
  let lastError: unknown;

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const response = await fetch(url, {
        method,
        headers: {
          accept: "application/json",
          "user-agent": "clouds.exchange/0.1 (+https://clouds.exchange)",
          ...(body ? { "content-type": "application/json" } : {}),
          ...headers,
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(timeoutMs),
        ...(revalidate != null ? { next: { revalidate } } : {}),
      });

      if (response.status === 429) {
        const retryAfter = Number(response.headers.get("retry-after") ?? "1");
        if (attempt < retries) {
          await new Promise((r) => setTimeout(r, Math.min(2500, retryAfter * 1000 || 600)));
          continue;
        }
      }

      if (!response.ok) {
        const text = await response.text().catch(() => "");
        throw new HttpError(
          `Upstream ${response.status}${text ? `: ${text.slice(0, 160)}` : ""}`,
          response.status,
          url,
        );
      }

      return (await response.json()) as T;
    } catch (error) {
      lastError = error;
      if (error instanceof HttpError && error.status < 500 && error.status !== 429) throw error;
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 250 * (attempt + 1)));
        continue;
      }
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new HttpError("Upstream request failed", 502, url);
}

export function withTimeoutSignal(ms: number): AbortSignal {
  return AbortSignal.timeout(ms);
}
