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
            Clouds.exchange is a non-custodial trading interface that routes orders through
            decentralized exchanges and wallet infrastructure. We do not hold, custody, or
            control user funds at any point.
          </p>
        </section>
        <section>
          <h2 className="mb-2 text-[14px] font-semibold text-ink">2. Eligibility and risk</h2>
          <p>
            Crypto assets are volatile and trading can result in total loss. You are
            responsible for complying with the laws of your jurisdiction. By using the
            service you confirm you are not a resident of a sanctioned jurisdiction and
            that you understand the risks involved.
          </p>
        </section>
        <section>
          <h2 className="mb-2 text-[14px] font-semibold text-ink">3. Wallets and keys</h2>
          <p>
            You retain sole control of your wallets and private keys. Embedded wallets are
            non-custodial and exportable. Never share seed phrases or private keys with
            anyone, including Clouds.exchange staff.
          </p>
        </section>
        <section>
          <h2 className="mb-2 text-[14px] font-semibold text-ink">4. Fees</h2>
          <p>
            Network and swap fees are charged by the underlying protocols and may apply in
            addition to any platform fee disclosed at execution time.
          </p>
        </section>
        <section>
          <h2 className="mb-2 text-[14px] font-semibold text-ink">5. No financial advice</h2>
          <p>
            Nothing on Clouds.exchange constitutes financial, investment, or tax advice.
            Token risk scores, security flags, and market data are informational only.
          </p>
        </section>
        <section>
          <h2 className="mb-2 text-[14px] font-semibold text-ink">6. Contact</h2>
          <p>
            Questions about these terms can be sent through the waitlist contact channel
            at <a href="mailto:legal@clouds.exchange" className="text-brand-bright hover:underline">legal@clouds.exchange</a>.
          </p>
        </section>
      </div>
    </div>
  );
}
