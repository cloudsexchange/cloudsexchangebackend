"use client";

import { useState } from "react";
import { AlertTriangle, CheckCircle2, CircleHelp, ExternalLink, ShieldAlert, ShieldCheck } from "lucide-react";
import type { SecurityView } from "@/lib/view-types";
import { shortAddress } from "@clouds/core";
import { Panel } from "@/components/common/format";
import { cn } from "@/lib/utils";

const LEVEL_TONE: Record<string, string> = {
  low: "text-up",
  moderate: "text-info",
  elevated: "text-warn",
  high: "text-down",
  critical: "text-down",
};

const SEVERITY_TONE: Record<string, string> = {
  info: "text-ink-3",
  low: "text-up",
  medium: "text-warn",
  high: "text-down",
  critical: "text-down",
  unknown: "text-ink-3",
};

function Signal({ label, value }: { label: string; value: boolean | null }) {
  return (
    <div className="flex items-center justify-between gap-2 border-b border-line/60 py-1.5 text-[11px] last:border-b-0">
      <span className="text-ink-3">{label}</span>
      {value == null ? (
        <span className="inline-flex items-center gap-1 text-ink-3"><CircleHelp className="h-3 w-3" /> Unknown</span>
      ) : value ? (
        <span className="inline-flex items-center gap-1 text-down"><AlertTriangle className="h-3 w-3" /> Yes</span>
      ) : (
        <span className="inline-flex items-center gap-1 text-up"><CheckCircle2 className="h-3 w-3" /> No</span>
      )}
    </div>
  );
}

export function SecurityPanel({ security }: { security: SecurityView }) {
  const [showAll, setShowAll] = useState(false);
  const risk = security.risk;
  const factors = risk?.factors ?? [];
  const visible = showAll ? factors : factors.slice(0, 7);

  return (
    <div className="space-y-3">
      <Panel
        title={
          <span className="inline-flex items-center gap-1.5">
            {security.available ? <ShieldCheck className="h-3.5 w-3.5" /> : <ShieldAlert className="h-3.5 w-3.5" />}
            Token risk
          </span>
        }
        action={
          <span className="text-[10px] text-ink-3">
            {security.provider ?? "No provider"} · {new Date(security.fetchedAt).toLocaleTimeString("en-US", { hour12: false })}
          </span>
        }
      >
        {!security.available || !risk ? (
          <div className="space-y-2">
            <p className="text-[12px] leading-relaxed text-ink-2">
              A security report is not available for this token.
            </p>
            <p className="text-[11px] leading-relaxed text-ink-3">
              {security.reason ?? "The provider did not return data. Unknown is not the same as safe."}
            </p>
            {security.sources.length > 0 ? (
              <p className="text-[10px] text-ink-3">Checked: {security.sources.join(", ")}</p>
            ) : null}
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex items-end justify-between gap-3">
              <div>
                <div className="text-[10px] uppercase tracking-wide text-ink-3">Risk score</div>
                <div className="flex items-baseline gap-1.5">
                  <span className={cn("num text-[26px] font-semibold leading-none", LEVEL_TONE[risk.level])}>{risk.score}</span>
                  <span className="text-[11px] text-ink-3">/ 100</span>
                </div>
              </div>
              <div className="text-right">
                <span className={cn("text-[12px] font-medium capitalize", LEVEL_TONE[risk.level])}>{risk.level} risk</span>
                <div className="text-[10px] text-ink-3">
                  Confidence {Math.round(risk.confidence * 100)}% · {risk.unknownCount} unknown
                </div>
              </div>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-elevated" aria-hidden>
              <div
                className={cn(
                  "h-full",
                  risk.level === "low" ? "bg-up" : risk.level === "moderate" ? "bg-info" : risk.level === "elevated" ? "bg-warn" : "bg-down",
                )}
                style={{ width: `${Math.max(4, risk.score)}%` }}
              />
            </div>
            <p className="text-[10px] leading-relaxed text-ink-3">{risk.disclaimer}</p>

            <div className="space-y-0.5">
              {visible.map((factor) => (
                <div key={factor.id} className="flex items-start gap-2 border-b border-line/60 py-1.5 last:border-b-0">
                  <span className={cn("mt-1 h-1.5 w-1.5 shrink-0 rounded-full", SEVERITY_TONE[factor.severity] === "text-ink-3" ? "bg-ink-3" : factor.severity === "low" ? "bg-up" : factor.severity === "medium" ? "bg-warn" : factor.severity === "unknown" ? "bg-ink-3" : "bg-down")} />
                  <div className="min-w-0 flex-1">
                    <div className={cn("text-[11px] font-medium", factor.severity === "unknown" ? "text-ink-2" : SEVERITY_TONE[factor.severity])}>
                      {factor.label}
                    </div>
                    <div className="text-[10px] leading-relaxed text-ink-3">{factor.detail}</div>
                  </div>
                </div>
              ))}
              {factors.length > 7 ? (
                <button onClick={() => setShowAll((value) => !value)} className="pt-1 text-[10px] text-brand-bright hover:underline">
                  {showAll ? "Show fewer signals" : `Show all ${factors.length} signals`}
                </button>
              ) : null}
            </div>
          </div>
        )}
      </Panel>

      {security.available ? (
        <Panel title="Contract signals">
          <div className="grid gap-x-4 sm:grid-cols-2">
            <Signal label="Honeypot" value={security.honeypot} />
            <Signal label="Mint authority" value={security.mintAuthority} />
            <Signal label="Freeze authority" value={security.freezeAuthority} />
            <Signal label="Blacklist" value={security.blacklist} />
            <Signal label="Proxy contract" value={security.proxy} />
            <Signal label="Hidden owner" value={security.hiddenOwner} />
            <Signal label="Open source" value={security.openSource == null ? null : !security.openSource} />
            <Signal label="Pausable" value={security.pausable} />
            <Signal label="Anti-whale limits" value={security.antiWhale} />
            <Signal label="Modifiable tax" value={security.slippageModifiable} />
          </div>
          <div className="mt-2 grid grid-cols-2 gap-2 border-t border-line pt-2 text-[11px]">
            <div className="flex justify-between"><span className="text-ink-3">Buy tax</span><span className="num">{(security.buyTaxBps ?? 0) / 100}%</span></div>
            <div className="flex justify-between"><span className="text-ink-3">Sell tax</span><span className="num">{(security.sellTaxBps ?? 0) / 100}%</span></div>
            <div className="flex justify-between"><span className="text-ink-3">LP locked</span><span className="num">{security.lpLockedBps == null ? "Unknown" : `${security.lpLockedBps / 100}%`}</span></div>
            <div className="flex justify-between"><span className="text-ink-3">Holders</span><span className="num">{security.holderCount?.toLocaleString("en-US") ?? "Unknown"}</span></div>
          </div>
        </Panel>
      ) : null}

      {security.holders.length > 0 ? (
        <Panel title={`Top holders · ${security.holders.length} shown`} dense>
          <table className="dt">
            <thead>
              <tr>
                <th className="pl-3">Address</th>
                <th>Tag</th>
                <th className="text-right">Share</th>
                <th className="pr-3 text-right">Locked</th>
              </tr>
            </thead>
            <tbody>
              {security.holders.slice(0, 10).map((holder) => (
                <tr key={holder.address}>
                  <td className="num pl-3 text-[11px] text-ink-2">{shortAddress(holder.address, 6, 5)}</td>
                  <td className="text-[10px] text-ink-3">{holder.tag ?? (holder.isContract ? "contract" : "wallet")}</td>
                  <td className="num text-right text-[11px]">{(holder.percentBps / 100).toFixed(2)}%</td>
                  <td className="pr-3 text-right text-[10px] text-ink-3">{holder.isLocked == null ? "—" : holder.isLocked ? "Locked" : "Unlocked"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {security.creatorAddress ? (
            <div className="flex items-center justify-between border-t border-line px-3 py-2 text-[10px] text-ink-3">
              <span>Creator {shortAddress(security.creatorAddress, 5, 4)}</span>
              <span>{security.creatorPercentBps == null ? "Allocation unknown" : `${security.creatorPercentBps / 100}% held`}</span>
            </div>
          ) : null}
        </Panel>
      ) : null}

      <div className="flex flex-wrap gap-2 px-1 text-[10px] text-ink-3">
        {security.sources.map((source) => (
          <span key={source} className="inline-flex items-center gap-1">
            <ExternalLink className="h-3 w-3" /> {source}
          </span>
        ))}
      </div>
    </div>
  );
}
