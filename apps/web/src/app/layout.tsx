import type { Metadata, Viewport } from "next";
import { Analytics } from "@vercel/analytics/next";
import { SpeedInsights } from "@vercel/speed-insights/next";
import { GeistSans } from "geist/font/sans";
import { GeistMono } from "geist/font/mono";
import { AppShell } from "@/components/shell/app-shell";
import { Providers } from "@/components/providers";
import { getPublicConfig } from "@/lib/env";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_APP_URL ?? "https://clouds.exchange"),
  title: {
    default: "Clouds — Multi-chain trading terminal",
    template: "%s · Clouds",
  },
  description:
    "Clouds is a multi-chain trading terminal with live market discovery, token risk data, smart-money tracking, social callouts, and non-custodial execution.",
  applicationName: "Clouds",
  robots: { index: false, follow: false },
  icons: {
    icon: [
      { url: "/clouds-exchange-icon.png", type: "image/png", sizes: "919x919" },
      { url: "/clouds-exchange-nobg.png", type: "image/png", sizes: "919x919" },
    ],
    apple: "/clouds-exchange-icon.png",
  },
  openGraph: {
    title: "Clouds — Multi-chain trading terminal",
    description:
      "Live market discovery, risk data, smart-money tracking, and non-custodial execution across Solana and EVM chains.",
    type: "website",
  },
};

export const viewport: Viewport = {
  themeColor: "#050608",
  colorScheme: "dark",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const config = getPublicConfig();
  return (
    <html
      lang="en"
      className={`${GeistSans.variable} ${GeistMono.variable} dark`}
      data-type="software"
    >
      <head>
        <meta name="page-type" content="software" />
        <meta name="site-kind" content="software" />
      </head>
      <body>
        <Providers privyAppId={config.wallets.privyAppId}>
          <AppShell config={config}>{children}</AppShell>
        </Providers>
        <Analytics />
        <SpeedInsights />
      </body>
    </html>
  );
}
