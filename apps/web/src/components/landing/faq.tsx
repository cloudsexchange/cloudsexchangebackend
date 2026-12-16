"use client";

import { useState } from "react";
import { ChevronDown } from "lucide-react";

const FAQS = [
  {
    q: "What is Clouds.exchange?",
    a: "Clouds.exchange is a multi-chain trading terminal that combines token discovery, live market data, advanced charting, and non-custodial execution in one interface — built for traders who move fast across Solana and EVM markets.",
  },
  {
    q: "When will Clouds.exchange launch?",
    a: "We are in early access. Join the waitlist and we will reach out by email when your spot opens. The terminal is already live for early users — waitlist members get priority.",
  },
  {
    q: "Which blockchains are supported?",
    a: "Solana is live today, alongside Ethereum, Base, BNB Smart Chain, Arbitrum, Polygon, Optimism, Avalanche, Linea, Mantle and Scroll. Additional ecosystems are on the roadmap.",
  },
  {
    q: "Is Clouds.exchange custodial?",
    a: "No. Clouds never holds your funds. You connect an external wallet or use a non-custodial embedded wallet you control — signing and settlement happen on-chain through the underlying DEX infrastructure.",
  },
  {
    q: "How do I get early access?",
    a: "Enter your email in the waitlist form on this page. We review signups continuously and invite members in batches. Your X handle is optional but helps us reach you.",
  },
  {
    q: "How do referrals and rewards work?",
    a: "Every account gets a referral link. When a trader you invite executes swaps, you earn a share of the platform fees they generate — rewards are computed from recorded fees and visible in your dashboard. A public leaderboard ranks traders by verified on-chain results.",
  },
  {
    q: "Will there be fees for trading?",
    a: "Trades route through standard DEX liquidity, so network and swap fees apply as usual. Clouds may apply a small platform fee on executed swaps — final fee terms will be published before general availability.",
  },
];

export function LandingFaq() {
  const [open, setOpen] = useState<number | null>(0);
  return (
    <div className="divide-y divide-line rounded-lg border border-line bg-panel">
      {FAQS.map((faq, i) => {
        const isOpen = open === i;
        return (
          <div key={faq.q}>
            <button
              type="button"
              onClick={() => setOpen(isOpen ? null : i)}
              aria-expanded={isOpen}
              className="flex w-full items-center justify-between gap-4 px-4 py-3.5 text-left text-[13px] font-medium text-ink transition-colors hover:text-ink-2"
            >
              {faq.q}
              <ChevronDown
                className={`h-4 w-4 shrink-0 text-ink-2 transition-transform duration-200 ${isOpen ? "rotate-180" : ""}`}
              />
            </button>
            {isOpen ? (
              <p className="px-4 pb-4 text-[12.5px] leading-relaxed text-ink-2">{faq.a}</p>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
