import { NextResponse, type NextRequest } from "next/server";
import { ZodError, type ZodType } from "zod";
import { ForbiddenError, UnauthorizedError } from "@/lib/auth/session";
import { rateLimit } from "@/lib/rate-limit";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export interface ApiMeta {
  requestId: string;
  startedAt: number;
}

type Handler = (req: NextRequest, meta: ApiMeta) => Promise<Response> | Response;

export function json(data: unknown, meta: ApiMeta, status = 200, headers?: Record<string, string>) {
  return NextResponse.json(data, {
    status,
    headers: {
      "x-request-id": meta.requestId,
      "cache-control": "no-store",
      ...headers,
    },
  });
}

export function withApi(handler: Handler) {
  return async (req: NextRequest): Promise<Response> => {
    const meta: ApiMeta = { requestId: crypto.randomUUID(), startedAt: Date.now() };
    try {
      if (req.method !== "GET" && req.method !== "HEAD") {
        assertSameOrigin(req);
      }
      return await handler(req, meta);
    } catch (error) {
      if (error instanceof ApiError) {
        return json({ error: { code: error.code, message: error.message, details: error.details } }, meta, error.status);
      }
      if (error instanceof UnauthorizedError) {
        return json({ error: { code: "unauthorized", message: error.message } }, meta, 401);
      }
      if (error instanceof ForbiddenError) {
        return json({ error: { code: "forbidden", message: error.message } }, meta, 403);
      }
      if (error instanceof ZodError) {
        return json(
          {
            error: {
              code: "validation_error",
              message: "Some fields are invalid.",
              details: error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
            },
          },
          meta,
          422,
        );
      }
      console.error(
        JSON.stringify({
          level: "error",
          requestId: meta.requestId,
          path: req.nextUrl.pathname,
          method: req.method,
          message: error instanceof Error ? error.message : String(error),
          durationMs: Date.now() - meta.startedAt,
        }),
      );
      return json(
        { error: { code: "internal_error", message: "The request could not be completed. Try again." } },
        meta,
        500,
      );
    }
  };
}

export function withApiContext<T>(
  handler: (req: NextRequest, context: T, meta: ApiMeta) => Promise<Response> | Response,
) {
  return (req: NextRequest, context: T): Promise<Response> => withApi((request, meta) => handler(request, context, meta))(req);
}

export function assertSameOrigin(req: NextRequest): void {
  const origin = req.headers.get("origin");
  if (!origin) return;
  const host = req.headers.get("host");
  try {
    if (new URL(origin).host !== host) {
      throw new ApiError(403, "cross_origin", "Cross-origin request rejected.");
    }
  } catch {
    throw new ApiError(403, "cross_origin", "Invalid origin.");
  }
}

export function clientIp(req: NextRequest): string {
  return (
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip") ||
    "unknown"
  );
}

export async function enforceRateLimit(
  key: string,
  limit: number,
  windowSeconds: number,
  meta: ApiMeta,
): Promise<void> {
  const result = await rateLimit(key, limit, windowSeconds);
  if (!result.ok) {
    throw new ApiError(429, "rate_limited", "Too many requests. Slow down and try again shortly.", {
      retryAfterSeconds: Math.ceil((result.resetAt - Date.now()) / 1000),
    });
  }
}

export async function readJson<T>(req: NextRequest, schema: ZodType<T>): Promise<T> {
  const text = await req.text();
  if (text.length > 64_000) throw new ApiError(413, "payload_too_large", "Request body is too large.");
  let raw: unknown;
  try {
    raw = text ? JSON.parse(text) : {};
  } catch {
    throw new ApiError(400, "invalid_json", "Request body must be valid JSON.");
  }
  return schema.parse(raw);
}

export function searchParams(req: NextRequest) {
  return req.nextUrl.searchParams;
}
