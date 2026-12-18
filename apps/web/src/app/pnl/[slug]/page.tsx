import { PublicPnlCard } from "@/components/portfolio/public-pnl-card";

export const dynamic = "force-dynamic";

interface PageProps {
  params: Promise<{ slug: string }>;
}

export async function generateMetadata({ params }: PageProps) {
  const { slug } = await params;
  return {
    title: `PNL Card · ${slug.slice(0, 6)}`,
    description: "A shareable PNL card generated from verified Clouds.exchange trading history.",
  };
}

export default async function PnlPage({ params }: PageProps) {
  const { slug } = await params;
  return <PublicPnlCard slug={slug} />;
}
