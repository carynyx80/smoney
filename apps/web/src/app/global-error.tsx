'use client';
import { useEffect } from 'react';

const isStaleBuild = (e: Error) => e.name === 'ChunkLoadError' || /Loading (CSS )?chunk|dynamically imported module/i.test(e.message);

/** Last-resort error screen. After a new deploy an open tab can ask for files that no longer exist: reload once. */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    if (!isStaleBuild(error)) return;
    const key = 'sm_reloaded_at';
    const last = Number(sessionStorage.getItem(key) ?? 0);
    if (Date.now() - last > 30_000) {
      sessionStorage.setItem(key, String(Date.now()));
      window.location.reload();
    }
  }, [error]);

  return (
    <html lang="en">
      <body style={{ background: '#000', color: '#fff', fontFamily: 'system-ui, sans-serif', minHeight: '100vh', display: 'grid', placeItems: 'center', margin: 0, padding: 24 }}>
        <div style={{ textAlign: 'center', maxWidth: 360 }}>
          <h1 style={{ fontSize: 22, fontWeight: 600, margin: 0 }}>{isStaleBuild(error) ? 'Updating Okxmoney…' : 'Something went wrong'}</h1>
          <p style={{ color: '#a1a1aa', fontSize: 15, lineHeight: 1.5, marginTop: 12 }}>
            {isStaleBuild(error) ? 'A new version just went live. One moment.' : 'Please try again. Your money is safe.'}
          </p>
          <button type="button" onClick={() => (isStaleBuild(error) ? window.location.reload() : reset())} style={{ marginTop: 20, height: 44, padding: '0 22px', borderRadius: 999, border: 0, background: '#fff', color: '#000', fontWeight: 600, fontSize: 15 }}>
            {isStaleBuild(error) ? 'Reload' : 'Try again'}
          </button>
        </div>
      </body>
    </html>
  );
}
