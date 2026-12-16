import { CHAINS } from "@clouds/core";
import { ChainIcon } from "@/components/common/chain-icon";

/**
 * Infinite chain ticker — pure CSS marquee (no JS). Two identical halves
 * make the -50% translate loop seamlessly. Only live chains.
 */
export function ChainMarquee() {
  const chains = CHAINS.filter((c) => c.status !== "coming_soon");
  return (
    <div className="overflow-hidden border-y border-line bg-surface/40 py-3.5" aria-hidden="true">
      <div className="marquee-track">
        {[0, 1].map((half) => (
          <div key={half} className="flex shrink-0 items-center gap-8 pr-8">
            {chains.map((chain) => (
              <span key={chain.id} className="flex items-center gap-2.5 text-[12px] font-medium text-ink-2">
                <ChainIcon chain={chain.id} size={16} />
                {chain.name}
              </span>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
