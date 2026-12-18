import { NextRequest, NextResponse } from "next/server";
import { recordLiveTrade, recordLiveDiscovery, enrichAndStore } from "@/lib/market/live";
import type { LiveTrade } from "@/lib/market/live";

export const runtime = "edge";

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const body = await req.json();
    const trade: LiveTrade = {
      chain: body.chain,
      tokenAddress: body.tokenAddress,
      poolAddress: body.poolAddress ?? null,
      txHash: body.txHash,
      side: body.side,
      priceUsd: body.priceUsd ?? null,
      volumeUsd: body.volumeUsd ?? null,
      baseAmount: body.baseAmount ?? null,
      quoteAmount: body.quoteAmount ?? null,
      wallet: body.wallet ?? null,
      timestamp: body.timestamp,
      ingestedAt: new Date().toISOString(),
    };

    const recorded = recordLiveTrade(trade);
    if (recorded) {
      void enrichAndStore("solana", trade.tokenAddress, "pumpportal");
    }

    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json({ error: "Invalid trade payload" }, { status: 400 });
  }
}
