import { CalloutDetail } from "@/components/social/callout-detail";

export const dynamic = "force-dynamic";

interface PageProps {
  params: Promise<{ id: string }>;
}

export async function generateMetadata({ params }: PageProps) {
  const { id } = await params;
  return { title: `Callout ${id.slice(0, 8)} · Social` };
}

export default async function CalloutPage({ params }: PageProps) {
  const { id } = await params;
  return <CalloutDetail id={id} />;
}
