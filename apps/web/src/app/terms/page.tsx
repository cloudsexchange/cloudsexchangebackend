export const metadata = { title: "Terms of Service" };

export default function TermsPage() {
  return (
    <div className="mx-auto max-w-2xl px-4 py-16 sm:px-6">
      <h1 className="text-2xl font-semibold tracking-tight">Terms of Service</h1>
      <p className="mt-2 text-[12px] text-ink-3">Last updated: December 2025</p>
      <div className="mt-8 space-y-5 text-[13px] leading-relaxed text-ink-2">
        <section>
          <h2 className="mb-2 text-[14px] font-semibold text-ink">1. The service</h2>
          <p>
            Clouds.exchange is a non-custodial interface that helps you discover tokens, view market data, and execute
            swaps through decentralized exchanges and your own wallet. We do not hold, custody, or control user funds
            at any point. Embedded wallets (via Privy) are non-custodial and exportable; we never see your private keys
            or seed phrases.
          </p>
        </section>
        <section>
          <h2 className="mb-2 text-[14px] font-semibold text-ink">2. Eligibility</h2>
          <p>
            You must be at least 18 years old and able to form a binding contract. You represent that you are not a
            resident of, and are not located in, any jurisdiction subject to comprehensive sanctions, and that your use
            of the service does not violate any law or regulation that applies to you. We may refuse or terminate
            accounts that violate these terms.
          </p>
        </section>
        <section>
          <h2 className="mb-2 text-[14px] font-semibold text-ink">3. No custody, irreversible transactions</h2>
          <p>
            Every transaction you approve is signed by your wallet and settles on a public blockchain. Blockchain
            transactions are irreversible once confirmed. You are solely responsible for reviewing the token, amount,
            network, and destination before signing. We are not a party to your transactions and cannot reverse,
            refund, or recover them.
          </p>
        </section>
        <section>
          <h2 className="mb-2 text-[14px] font-semibold text-ink">4. Risks</h2>
          <p>
            Crypto assets are highly volatile and can lose all value. Tokens may be scams, honeypots, or rug pulls;
            market data, risk scores, and security flags are informational only and may be incomplete or wrong. Smart
            contracts, oracles, liquidity pools, and bridges can fail or be exploited. Past performance never guarantees
            future results. Only risk funds you can afford to lose.
          </p>
        </section>
        <section>
          <h2 className="mb-2 text-[14px] font-semibold text-ink">5. Fees</h2>
          <p>
            A platform fee of 0.75% is applied to completed swaps and is disclosed at quote time. Network gas fees,
            DEX protocol fees, price impact, and slippage are charged by the underlying protocols and can be
            significant, especially on thin liquidity. Fees are only collected on confirmed executions; failed
            transactions are not charged the platform fee.
          </p>
        </section>
        <section>
          <h2 className="mb-2 text-[14px] font-semibold text-ink">6. Quotes, orders, and copy trading</h2>
          <p>
            Quotes are time-limited estimates generated from third-party liquidity providers and may change or become
            unavailable before you sign. Limit, DCA, and trailing orders are executed by our worker only when market
            conditions trigger; execution is subject to liquidity, gas, and provider availability, and orders may
            expire or fail. Copy trading mirrors another wallet's activity according to rules you set; the tracked
            wallet's performance is not a guarantee of yours, and you remain responsible for every trade your account
            executes.
          </p>
        </section>
        <section>
          <h2 className="mb-2 text-[14px] font-semibold text-ink">7. Market data and providers</h2>
          <p>
            Prices, charts, security scores, and token metadata come from third-party providers (including
            GeckoTerminal, DexScreener, Helius, Birdeye, Jupiter, 0x, and others) and may be delayed, inaccurate, or
            unavailable. Provider outages may degrade or suspend parts of the service. We do not warrant data accuracy
            or fitness for a particular purpose.
          </p>
        </section>
        <section>
          <h2 className="mb-2 text-[14px] font-semibold text-ink">8. Acceptable use</h2>
          <p>You agree not to:</p>
          <ul className="mt-1 list-disc space-y-1 pl-5">
            <li>Use the service for money laundering, sanctions evasion, fraud, or market manipulation.</li>
            <li>Attempt to bypass rate limits, access controls, fee collection, or security measures.</li>
            <li>Scrape or abuse the API beyond reasonable personal use.</li>
            <li>Upload malicious content, impersonate others, or harass users.</li>
            <li>Create multiple accounts to abuse referrals, airdrops, or promotions.</li>
          </ul>
          <p className="mt-2">
            We may suspend or terminate accounts that violate these terms, with or without notice where lawful.
          </p>
        </section>
        <section>
          <h2 className="mb-2 text-[14px] font-semibold text-ink">9. Third-party services</h2>
          <p>
            The service integrates with third parties — wallet providers (Privy), exchanges and RPC providers, the MoonPay
            on-ramp, Supabase, Vercel, Railway, Upstash, and AI providers. Your use of integrated features may be subject
            to those providers' own terms. We are not responsible for third-party acts or omissions.
          </p>
        </section>
        <section>
          <h2 className="mb-2 text-[14px] font-semibold text-ink">10. Intellectual property</h2>
          <p>
            The Clouds.exchange name, interface, and original content are our property. Token names, logos, and market
            data belong to their respective owners. You retain ownership of content you post; you grant us a license to
            display it as needed to operate the service.
          </p>
        </section>
        <section>
          <h2 className="mb-2 text-[14px] font-semibold text-ink">11. Disclaimers</h2>
          <p>
            THE SERVICE IS PROVIDED "AS IS" AND "AS AVAILABLE" WITHOUT WARRANTIES OF ANY KIND, EXPRESS OR IMPLIED,
            INCLUDING MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE, AND NON-INFRINGEMENT. WE DO NOT GUARANTEE
            UNINTERRUPTED OR ERROR-FREE OPERATION, EXECUTION PRICES, OR THAT ANY TRADE WILL SUCCEED.
          </p>
        </section>
        <section>
          <h2 className="mb-2 text-[14px] font-semibold text-ink">12. Limitation of liability</h2>
          <p>
            TO THE MAXIMUM EXTENT PERMITTED BY LAW, CLOUDS.EXCHANGE AND ITS OPERATORS WILL NOT BE LIABLE FOR INDIRECT,
            INCIDENTAL, SPECIAL, CONSEQUENTIAL, OR PUNITIVE DAMAGES, OR FOR LOST PROFITS, LOST FUNDS, OR TRADING
            LOSSES, ARISING FROM YOUR USE OF THE SERVICE. OUR TOTAL LIABILITY FOR ANY CLAIM WILL NOT EXCEED THE FEES YOU
            PAID US IN THE 12 MONTHS BEFORE THE CLAIM. Some jurisdictions do not allow these limits; they apply to the
            fullest extent permitted.
          </p>
        </section>
        <section>
          <h2 className="mb-2 text-[14px] font-semibold text-ink">13. Indemnification</h2>
          <p>
            You agree to indemnify and hold harmless Clouds.exchange from claims, losses, and expenses (including
            reasonable legal fees) arising from your use of the service, your violation of these terms, or your violation
            of any law or third-party right.
          </p>
        </section>
        <section>
          <h2 className="mb-2 text-[14px] font-semibold text-ink">14. Governing law and disputes</h2>
          <p>
            These terms are governed by the laws of the jurisdiction in which Clouds.exchange is established, without
            regard to conflict-of-law rules. Disputes will be resolved in the courts of that jurisdiction, unless
            mandatory consumer-protection law in your country of residence provides otherwise.
          </p>
        </section>
        <section>
          <h2 className="mb-2 text-[14px] font-semibold text-ink">15. Changes to terms</h2>
          <p>
            We may update these terms; material changes will be posted here with a revised date. Continued use after
            changes constitutes acceptance. If you do not agree, stop using the service and delete your account.
          </p>
        </section>
        <section>
          <h2 className="mb-2 text-[14px] font-semibold text-ink">16. Contact</h2>
          <p>
            Questions about these terms:{" "}
            <a href="mailto:legal@clouds.exchange" className="text-brand-bright hover:underline">legal@clouds.exchange</a>.
          </p>
        </section>
      </div>
    </div>
  );
}
