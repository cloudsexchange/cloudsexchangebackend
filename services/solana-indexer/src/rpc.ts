import type { HeliusTransaction } from "@clouds/core/solana";

/**
 * Minimal JSON-RPC client for `getTransaction`.
 *
 * The free Helius plan exposes the standard Solana RPC and the standard
 * `logsSubscribe` WebSocket method, but not the enhanced
 * `transactionSubscribe`. We therefore subscribe to program logs and fetch
 * each signature individually here.
 */

export class RpcError extends Error {
  readonly retryable: boolean;
  readonly status: number | null;

  constructor(message: string, retryable: boolean, status: number | null = null) {
    super(message);
    this.name = "RpcError";
    this.retryable = retryable;
    this.status = status;
  }
}

export interface GetTransactionOptions {
  url: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

interface RpcResponse {
  result?: HeliusTransaction | null;
  error?: { code?: number; message?: string };
}

/** The RPC tells us the minimum maxSupportedTransactionVersion it needs. */
function suggestedTxVersion(error: unknown): number | null {
  const message = error instanceof Error ? error.message : String(error);
  const match = /maxSupportedTransactionVersion":\s*(\d+)/.exec(message);
  if (!match) return null;
  const version = Number(match[1]);
  return Number.isInteger(version) && version >= 0 ? version : null;
}

async function fetchOnce(
  signature: string,
  url: string,
  maxSupportedTransactionVersion: number,
  fetchImpl: typeof fetch,
  timeoutMs: number,
): Promise<HeliusTransaction | null> {
  const response = await fetchImpl(url, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "getTransaction",
      params: [
        signature,
        {
          encoding: "jsonParsed",
          commitment: "confirmed",
          maxSupportedTransactionVersion,
        },
      ],
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (response.status === 429) {
    throw new RpcError("rate_limited", true, 429);
  }
  if (!response.ok) {
    throw new RpcError(`http_${response.status}`, response.status >= 500, response.status);
  }

  let body: RpcResponse;
  try {
    body = (await response.json()) as RpcResponse;
  } catch {
    throw new RpcError("invalid_json", true, response.status);
  }

  if (body.error) {
    const code = body.error.code ?? null;
    const message = body.error.message ?? "rpc_error";
    // -32004 = block not available, -32603 = internal error. Both are
    // frequently transient during the first moments after a signature lands.
    const retryable =
      code === -32004 ||
      code === -32603 ||
      code === -32005 ||
      code === -32015 ||
      /rate|limit|busy|not available|not found/i.test(message);
    throw new RpcError(`rpc_${code ?? "error"}: ${message}`, retryable, response.status);
  }

  return body.result ?? null;
}

/** One-shot `getVersion` probe used at startup to prove the endpoint works. */
export async function getVersion(url: string, timeoutMs = 10_000): Promise<string | null> {
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getVersion", params: [] }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) return null;
    const body = (await response.json()) as { result?: { "solana-core"?: string } };
    return body.result?.["solana-core"] ?? null;
  } catch {
    return null;
  }
}

export async function getTransaction(
  signature: string,
  options: GetTransactionOptions,
): Promise<HeliusTransaction | null> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 12_000;
  // Start at 0 and climb only when the cluster reports newer transaction
  // versions — newer versions exist on mainnet now, and an unsupported
  // request fails the whole fetch with -32015.
  let maxVersion = 0;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await fetchOnce(signature, options.url, maxVersion, fetchImpl, timeoutMs);
    } catch (error) {
      const suggested = suggestedTxVersion(error);
      if (suggested != null && suggested > maxVersion) {
        maxVersion = suggested;
        continue;
      }
      throw error;
    }
  }
  return null;
}
