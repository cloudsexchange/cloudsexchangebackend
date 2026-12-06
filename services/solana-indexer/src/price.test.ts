import { describe, expect, it } from "vitest";
import { fetchSolPriceUsd } from "./price";

function response(body: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    json: async () => body,
  } as Response;
}

function fakeFetch(handler: () => Response): typeof fetch {
  return (async () => handler()) as typeof fetch;
}

describe("fetchSolPriceUsd", () => {
  it("picks the deepest Solana pair", async () => {
    const price = await fetchSolPriceUsd(fakeFetch(() => response({
      pairs: [
        { chainId: "solana", priceUsd: "140.5", liquidity: { usd: 1_000_000 } },
        { chainId: "solana", priceUsd: "141.0", liquidity: { usd: 9_000_000 } },
        { chainId: "ethereum", priceUsd: "999", liquidity: { usd: 50_000_000 } },
      ],
    })));
    expect(price).toBe(141);
  });

  it("returns null when no usable Solana pair exists", async () => {
    const price = await fetchSolPriceUsd(fakeFetch(() => response({
      pairs: [{ chainId: "ethereum", priceUsd: "999", liquidity: { usd: 50_000_000 } }],
    })));
    expect(price).toBeNull();
  });

  it("throws on a provider error so the caller can log and retry", async () => {
    await expect(
      fetchSolPriceUsd(fakeFetch(() => response({}, false, 429))),
    ).rejects.toThrow("429");
  });
});
