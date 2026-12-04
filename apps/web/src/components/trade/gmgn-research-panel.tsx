"use client";

import { useQuery } from "@tanstack/react-query";
import { ShieldAlert, Users } from "lucide-react";
import { shortAddress } from "@clouds/core";
import { api } from "@/lib/client";
import type { GmgnTokenResearch } from "@/lib/gmgn";
import { Panel } from "@/components/common/format";

const pct = (v: number | null) => v == null ? "Unknown" : `${v.toFixed(1)}%`;
const label = (v: string | null) => v == null ? "Unknown" : v;

export function GmgnResearchPanel({ chain, address }: { chain: string; address: string }) {
  const query = useQuery({
    queryKey: ["gmgn-token", chain, address],
    queryFn: () => api<GmgnTokenResearch>(`/api/v1/gmgn/token/${chain}/${address}`),
    staleTime: 120_000,
  });
  const data = query.data;
  const risk = data?.security;
  return <Panel title={<span className="inline-flex items-center gap-1.5"><ShieldAlert className="h-3.5 w-3.5" /> GMGN risk & holders</span>} action={<span className="text-[10px] text-ink-3">GMGN</span>} dense>
    {query.isLoading ? <div className="space-y-2 p-3"><div className="h-4 animate-pulse rounded bg-elevated"/><div className="h-4 animate-pulse rounded bg-elevated"/></div> : null}
    {!query.isLoading && !data?.configured ? <p className="p-3 text-[11px] leading-relaxed text-ink-3">Add <code>GMGN_API_KEY</code> to the server environment to enable GMGN token risk and holder research.</p> : null}
    {query.error ? <p className="p-3 text-[11px] text-down">{query.error.message}</p> : null}
    {data?.configured ? <div className="space-y-3 p-3">
      {risk ? <div className="grid grid-cols-2 gap-x-3 gap-y-2 text-[11px]">
        <Stat label="Honeypot" value={label(risk.honeypot)} /><Stat label="Owner renounced" value={label(risk.ownerRenounced)} />
        <Stat label="Top 10 holders" value={pct(risk.top10SharePct)} /><Stat label="Dev team share" value={pct(risk.devSharePct)} />
        <Stat label="Insider share" value={pct(risk.insiderSharePct)} /><Stat label="Buy / sell tax" value={`${pct(risk.buyTaxPct)} / ${pct(risk.sellTaxPct)}`} />
        <Stat label="Wash trading" value={risk.washTrading == null ? "Unknown" : risk.washTrading ? "Flagged" : "Not flagged"} />
        <Stat label="Snipers" value={risk.sniperCount == null ? "Unknown" : String(risk.sniperCount)} />
      </div> : <p className="text-[11px] text-ink-3">No token security report was returned.</p>}
      <div className="border-t border-line pt-2">
        <h4 className="mb-1.5 inline-flex items-center gap-1 text-[10px] font-medium text-ink-2"><Users className="h-3 w-3"/> Top holders</h4>
        {data.holders.length ? <ul className="space-y-1.5">{data.holders.map((holder, i) => <li key={`${holder.address}-${i}`} className="flex items-center justify-between gap-2 text-[10px]">
          <span className="truncate text-ink-2">{holder.label || shortAddress(holder.address, 5, 4)}{holder.suspicious ? <span className="ml-1 text-warn">· suspicious</span> : null}</span>
          <span className="num shrink-0 text-ink-3">{pct(holder.sharePct)}{holder.usdValue == null ? "" : ` · $${holder.usdValue.toLocaleString("en-US", { maximumFractionDigits: 0 })}`}</span>
        </li>)}</ul> : <p className="text-[10px] text-ink-3">Holder data unavailable.</p>}
      </div>
      <p className="border-t border-line pt-2 text-[9px] leading-relaxed text-ink-3">Provider-reported signals; unknown fields are not a clean bill of health.</p>
    </div> : null}
  </Panel>;
}

function Stat({ label, value }: { label: string; value: string }) {
  return <div className="flex justify-between gap-2 border-b border-line/50 pb-1"><span className="text-ink-3">{label}</span><span className="text-right text-ink-2">{value}</span></div>;
}
