import Link from 'next/link';
import { LogoMark } from '@/components/ui/Logo';

export default function NotFound() {
  return (
    <main className="grid min-h-[100dvh] place-items-center bg-black px-6 text-center">
      <div>
        <LogoMark size={56} className="mx-auto" />
        <p className="mono-label mt-8">404</p>
        <h1 className="mt-3 text-[clamp(30px,5vw,44px)] font-semibold text-white">This page went unclaimed.</h1>
        <p className="mx-auto mt-3 max-w-[420px] text-[16px] leading-[1.55] text-[var(--muted)]">We could not find what you were looking for. Head back home and try again.</p>
        <div className="mt-8 flex justify-center gap-3">
          <Link href="/" className="btn btn-primary btn-lg">Go home</Link>
          <Link href="/app" className="btn btn-ghost btn-lg">Open the app</Link>
        </div>
      </div>
    </main>
  );
}
