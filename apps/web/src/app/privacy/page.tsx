export const metadata = { title: "Privacy Policy" };

export default function PrivacyPage() {
  return (
    <div className="mx-auto max-w-2xl px-4 py-16 sm:px-6">
      <h1 className="text-2xl font-semibold tracking-tight">Privacy Policy</h1>
      <p className="mt-2 text-[12px] text-ink-3">Last updated: December 2025</p>
      <div className="mt-8 space-y-5 text-[13px] leading-relaxed text-ink-2">
        <section>
          <h2 className="mb-2 text-[14px] font-semibold text-ink">1. Who we are</h2>
          <p>
            Clouds.exchange ("we", "us") operates a non-custodial crypto trading interface. This policy explains what
            personal information we collect, why, who processes it, and the choices you have. Contact:{" "}
            <a href="mailto:legal@clouds.exchange" className="text-brand-bright hover:underline">legal@clouds.exchange</a>.
          </p>
        </section>
        <section>
          <h2 className="mb-2 text-[14px] font-semibold text-ink">2. What we collect</h2>
          <ul className="list-disc space-y-1 pl-5">
            <li><strong>Account data:</strong> email address, username, display name, optional bio and avatar URL.</li>
            <li><strong>Age attestation:</strong> the date of birth you declare at signup, used only to verify you are at least 18.</li>
            <li><strong>Authentication data:</strong> session tokens, sign-in timestamps, and auth provider metadata managed by Supabase or Privy.</li>
            <li><strong>Wallet data:</strong> public wallet addresses you link, chain, label, and provider. We never see or store private keys or seed phrases.</li>
            <li><strong>Activity data:</strong> quotes, trades, orders, copy-trading strategies, watchlists, callouts, comments, follows, and notifications you create.</li>
            <li><strong>Technical data:</strong> IP address (used for rate limiting and security), request metadata, and error reports.</li>
            <li><strong>Waitlist data:</strong> email and optional X (Twitter) handle if you join the waitlist.</li>
            <li><strong>Cookies:</strong> a single httpOnly session cookie for authentication, plus preference storage in your browser.</li>
          </ul>
          <p className="mt-2">
            We do not collect payment card numbers, government ID, or seed phrases. Crypto purchases through MoonPay are
            handled entirely by MoonPay under its own privacy policy.
          </p>
        </section>
        <section>
          <h2 className="mb-2 text-[14px] font-semibold text-ink">3. How we use it</h2>
          <ul className="list-disc space-y-1 pl-5">
            <li>Provide and secure the service (authentication, sessions, rate limits, abuse prevention).</li>
            <li>Operate trading features: quotes, fee accounting, order and copy-trading records, portfolio views.</li>
            <li>Display public profiles, leaderboards, and social features you choose to make public.</li>
            <li>Send transactional messages (trade confirmations, order events) through Supabase Auth email.</li>
            <li>Detect and prevent fraud, cheating, and security incidents.</li>
          </ul>
          <p className="mt-2">We do not sell personal data, and we do not use it for advertising.</p>
        </section>
        <section>
          <h2 className="mb-2 text-[14px] font-semibold text-ink">4. Who processes it</h2>
          <p>The following third parties process data on our behalf or receive data necessary to provide their service:</p>
          <ul className="mt-1 list-disc space-y-1 pl-5">
            <li><strong>Supabase</strong> — authentication, database, and email delivery for account emails.</li>
            <li><strong>Vercel</strong> — web hosting, serverless functions, and privacy-friendly analytics.</li>
            <li><strong>Railway</strong> — background worker hosting for order execution and indexer services.</li>
            <li><strong>Upstash</strong> — Redis used for distributed rate limiting (keys expire within minutes).</li>
            <li><strong>Privy</strong> — optional embedded wallet and social-login authentication.</li>
            <li><strong>MoonPay</strong> — optional fiat on-ramp; receives your wallet address when you use it.</li>
            <li><strong>Market data providers</strong> (GeckoTerminal, DexScreener, Mobula, Helius, Birdeye, Alchemy, Jupiter, 0x, PumpPortal) — receive public blockchain queries; token addresses and market requests are inherent to providing prices and quotes.</li>
            <li><strong>OpenAI</strong> — receives aggregated, non-personal market statistics only for optional AI market briefings. No account data, emails, or wallet addresses are sent.</li>
            <li><strong>Sentry</strong> (if configured) — error reports that may include request metadata; no passwords, keys, or seed phrases are logged.</li>
          </ul>
        </section>
        <section>
          <h2 className="mb-2 text-[14px] font-semibold text-ink">5. Public vs private data</h2>
          <p>
            Wallet addresses, on-chain transactions, and market data are inherently public. Profile fields you mark public
            (profile, callouts, activity) are visible to anyone. You can restrict visibility in Settings → Privacy.
            Your email address is never displayed publicly.
          </p>
        </section>
        <section>
          <h2 className="mb-2 text-[14px] font-semibold text-ink">6. Retention</h2>
          <p>
            Account data is kept while your account is active. When you delete your account (Settings → Danger zone),
            your profile and personal data are removed. Financial records — trades, fee ledger entries, and on-chain
            transaction hashes — may be retained as required for accounting, fraud prevention, and legal obligations,
            and cannot be deleted from public blockchains. Waitlist entries are kept until early access is granted or
            you ask us to remove them.
          </p>
        </section>
        <section>
          <h2 className="mb-2 text-[14px] font-semibold text-ink">7. Your rights</h2>
          <p>
            Depending on your jurisdiction (including GDPR/UK GDPR and applicable US state laws), you may have rights to
            access, correct, export, or delete your personal data, and to object to certain processing. You can delete
            your account at any time in Settings. For other requests — access, portability, or questions — email{" "}
            <a href="mailto:legal@clouds.exchange" className="text-brand-bright hover:underline">legal@clouds.exchange</a>.
            We may need to verify your identity before acting on a request.
          </p>
        </section>
        <section>
          <h2 className="mb-2 text-[14px] font-semibold text-ink">8. Security</h2>
          <p>
            We use industry-standard measures: hashed passwords (scrypt), httpOnly secure session cookies, row-level
            security on the database, rate limiting, and TLS in transit. No system is perfectly secure; you are
            responsible for keeping your wallet credentials safe. Never share seed phrases.
          </p>
        </section>
        <section>
          <h2 className="mb-2 text-[14px] font-semibold text-ink">9. International transfers</h2>
          <p>
            Our processors may store or process data in the United States and other countries. By using the service you
            understand your data may be transferred internationally subject to the providers' safeguards.
          </p>
        </section>
        <section>
          <h2 className="mb-2 text-[14px] font-semibold text-ink">10. Children</h2>
          <p>
            The service is not directed at anyone under 18, and we do not knowingly collect data from minors. If you
            believe a minor has created an account, contact us and we will delete it.
          </p>
        </section>
        <section>
          <h2 className="mb-2 text-[14px] font-semibold text-ink">11. Changes</h2>
          <p>
            We may update this policy; material changes will be posted here with a revised date. Continued use after
            changes constitutes acceptance.
          </p>
        </section>
      </div>
    </div>
  );
}
