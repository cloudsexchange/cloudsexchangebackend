import { PageHeader } from "@/components/common/format";
import { IntelligenceBoard } from "@/components/intelligence/intelligence-board";

export const metadata = { title: "Intelligence" };
export const dynamic = "force-dynamic";

export default function IntelligencePage() {
  return (
    <div className="mx-auto max-w-[1180px] space-y-4">
      <PageHeader
        eyebrow="Market intelligence"
        title="Intelligence"
        description="A daily-style briefing computed from live pool breadth, turnover, and movers. When an AI provider is configured, it writes a narrative from these numbers only."
      />
      <IntelligenceBoard />
    </div>
  );
}
