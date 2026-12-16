export const metadata = { title: "Privacy Policy" };

export default function PrivacyPage() {
  return (
    <div className="mx-auto max-w-2xl px-4 py-16 sm:px-6">
      <h1 className="text-2xl font-semibold tracking-tight">Privacy Policy</h1>
      <p className="mt-2 text-[12px] text-ink-3">Last updated: December 2025</p>
      <div className="mt-8 space-y-5 text-[13px] leading-relaxed text-ink-2">
        <section>
          <h2 className="mb-2 text-[14px] font-semibold text-ink">1. What we collect</h2>
          <p>
            Account data you provide (email, username, optional social handle), wallet
            addresses you connect, waitlist signups, and standard server logs needed to
            operate the service. We do not sell personal data.
          </p>
        </section>
        <section>
          <h2 className="mb-2 text-[14px] font-semibold text-ink">2. Wallet data</h2>
          <p>
            Public wallet addresses and on-chain activity are inherently public. We read
            balances and transaction history to provide the service; we never see or store
            private keys or seed phrases.
          </p>
        </section>
        <section>
          <h2 className="mb-2 text-[14px] font-semibold text-ink">3. Waitlist data</h2>
          <p>
            Waitlist entries store your email and optional X username solely to manage
            early access. Access is restricted to authorized administrators.
          </p>
        </section>
        <section>
          <h2 className="mb-2 text-[14px] font-semibold text-ink">4. Cookies</h2>
          <p>
            We use essential cookies for authentication sessions and preferences. No
            advertising or third-party tracking cookies are used.
          </p>
        </section>
        <section>
          <h2 className="mb-2 text-[14px] font-semibold text-ink">5. Contact</h2>
          <p>
            Privacy questions:{" "}
            <a href="mailto:legal@clouds.exchange" className="text-brand-bright hover:underline">legal@clouds.exchange</a>.
          </p>
        </section>
      </div>
    </div>
  );
}
