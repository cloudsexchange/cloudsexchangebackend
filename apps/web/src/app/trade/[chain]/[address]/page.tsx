import { TokenTerminal } from "@/components/trade/token-terminal";

export const dynamic = "force-dynamic";

interface PageProps {
  params: Promise<{ chain: string; address: string }>;
}

export async function generateMetadata({ params }: PageProps) {
  const { chain, address } = await params;
  return {
    title: `${address.slice(0, 6)}… · ${chain} · Trade`,
  };
}

export default async function TokenPage({ params }: PageProps) {
  const { chain, address } = await params;
  return <TokenTerminal chain={chain} address={address} />;
}
