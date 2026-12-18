import type { NextConfig } from "next";

const securityHeaders = [
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "ALLOW-FROM https://auth.privy.io https://*.privy.io" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  // same-origin-allow-popups keeps opener isolation while letting wallet
  // provider popups (Base, Coinbase Smart Wallet, Privy) communicate back.
  { key: "Cross-Origin-Opener-Policy", value: "same-origin-allow-popups" },
  {
    key: "Content-Security-Policy",
    value: [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob: https:",
      "font-src 'self' data:",
      "connect-src 'self' https: wss:",
      // Privy renders its auth flow in a cross-origin iframe (frame-src =
      // where we can embed Privy; frame-ancestors = who can embed us).
      "frame-src 'self' https://auth.privy.io https://*.privy.io",
      "frame-ancestors 'self' http://localhost:* http://127.0.0.1:* https://*.vercel.app https://auth.privy.io https://*.privy.io https://clouds.exchange",
      "base-uri 'self'",
      "form-action 'self'",
    ].join("; "),
  },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  transpilePackages: ["@clouds/core"],
  experimental: {
    optimizePackageImports: ["lucide-react"],
  },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
