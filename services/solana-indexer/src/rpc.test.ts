import { describe, expect, it } from "vitest";
import { getTransaction, RpcError } from "./rpc";

const SIG = "sig-under-test";
const URL = "https://rpc.test";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("getTransaction", () => {
  it("fetches a transaction with jsonParsed encoding", async () => {
    const seen: { version?: number }[] = [];
    const fetchImpl = (async (_url: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as {
        method: string;
        params: [string, { maxSupportedTransactionVersion: number }];
      };
      seen.push({ version: body.params[1].maxSupportedTransactionVersion });
      return jsonResponse({ result: { signature: SIG, slot: 1 } });
    }) as typeof fetch;

    const tx = await getTransaction(SIG, { url: URL, fetchImpl });
    expect(tx?.signature).toBe(SIG);
    expect(seen).toEqual([{ version: 0 }]);
  });

  it("climbs maxSupportedTransactionVersion when the cluster reports v1+", async () => {
    const seen: number[] = [];
    const fetchImpl = (async (_url: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as {
        params: [string, { maxSupportedTransactionVersion: number }];
      };
      const version = body.params[1].maxSupportedTransactionVersion;
      seen.push(version);
      if (version < 1) {
        return jsonResponse({
          error: {
            code: -32015,
            message:
              'Transaction version (1) is not supported by the requesting client. Please try the request again with the following configuration parameter: "maxSupportedTransactionVersion": 1',
          },
        });
      }
      return jsonResponse({ result: { signature: SIG, slot: 2 } });
    }) as typeof fetch;

    const tx = await getTransaction(SIG, { url: URL, fetchImpl });
    expect(tx?.signature).toBe(SIG);
    expect(seen).toEqual([0, 1]);
  });

  it("propagates non-version RPC errors for the queue to retry", async () => {
    const fetchImpl = (async () =>
      jsonResponse({ error: { code: -32004, message: "Block not available for slot" } })) as typeof fetch;

    await expect(getTransaction(SIG, { url: URL, fetchImpl })).rejects.toBeInstanceOf(RpcError);
  });
});
