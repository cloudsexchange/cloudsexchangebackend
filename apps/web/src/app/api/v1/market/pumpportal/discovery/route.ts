import { NextRequest, NextResponse } from "next/server";
import { recordLiveDiscovery, enrichAndStore } from "@/lib/market/live";

export const runtime = "edge";

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const body = await req.json();
    recordLiveDiscovery({
      chain: body.chain,
      tokenAddress: body.tokenAddress,
      poolAddress: body.poolAddress ?? null,
      createdAt: body.at != null ? new Date(body.at).toISOString() : null,
      source: `pumpportal:${body.type?.toLowerCase() ?? "unknown"}`,
    });
    void enrichAndStore("solana", body.tokenAddress, "pumpportal");
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json({ error: "Invalid discovery payload" }, { status: 400 });
  }
}
