/** Shown on the real-money site: says plainly what works today. */
const TEST_APP = process.env.NEXT_PUBLIC_TEST_APP_URL;

export function LaunchNote({ className = '' }: { className?: string }) {
  if (process.env.NEXT_PUBLIC_PAPER_MODE !== 'false') return null;
  return (
    <div className={`rounded-2xl border border-[var(--line-strong)] bg-[var(--surface-2)] p-4 text-left text-[14px] leading-relaxed text-[var(--muted)] ${className}`}>
      <p><strong className="text-[var(--text)]">Real money, by invitation.</strong> Working now: sign in with X, add USDC on X Layer, send to an X username, and withdraw to your wallet. Cards, bank cash-out, card payments and other logins are not available yet.</p>
      {TEST_APP && <p className="mt-2">Not invited yet? <a className="underline underline-offset-4 hover:text-[var(--text)]" href={`${TEST_APP}/signin`}>Try the test-money beta</a>. Never send real crypto to it.</p>}
    </div>
  );
}
