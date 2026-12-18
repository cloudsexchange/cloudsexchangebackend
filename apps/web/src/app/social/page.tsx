import { Suspense } from "react";
import { PageHeader } from "@/components/common/format";
import { SocialWorkspace } from "@/components/social/social-workspace";

export const metadata = { title: "Social" };
export const dynamic = "force-dynamic";

export default function SocialPage() {
  return (
    <div className="mx-auto max-w-[1200px] space-y-4">
      <PageHeader
        eyebrow="Social trading"
        title="Social"
        description="Callouts, leaderboards, and trackers in one place. Verified holdings, transparent accounting, and real prices only."
      />
      <Suspense fallback={<div className="h-64 animate-pulse rounded-lg border border-line bg-panel" />}>
        <SocialWorkspace />
      </Suspense>
    </div>
  );
}
