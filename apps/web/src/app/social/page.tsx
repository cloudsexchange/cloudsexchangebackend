import { Suspense } from "react";
import { PageHeader } from "@/components/common/format";
import { SocialFeed } from "@/components/social/social-feed";

export const metadata = { title: "Social" };
export const dynamic = "force-dynamic";

export default function SocialPage() {
  return (
    <div className="mx-auto max-w-[1040px] space-y-4">
      <PageHeader
        eyebrow="Social trading"
        title="Social"
        description="Publish callouts with a live entry, follow traders, and track returns against the actual pool price. Nothing is back-filled."
      />
      <Suspense fallback={<div className="h-64 animate-pulse rounded-lg border border-line bg-panel" />}>
        <SocialFeed />
      </Suspense>
    </div>
  );
}
