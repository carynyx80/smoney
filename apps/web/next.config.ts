import type { NextConfig } from 'next';

const api = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';
/** Where the server-side proxy sends /sm-api. On Railway this is the private address, so the API sees the visitor's IP. */
const proxyTarget = process.env.API_INTERNAL_URL || api;
const testApp = process.env.NEXT_PUBLIC_PAPER_MODE === 'false' ? process.env.NEXT_PUBLIC_TEST_APP_URL : undefined;
const csp = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  `connect-src 'self' ${api} ${api.replace(/^http/, 'ws')} https:`,
  "frame-ancestors 'none'",
].join('; ');

const config: NextConfig = {
  transpilePackages: ['@okxmoney/shared'],
  reactStrictMode: true,
  // Same-origin proxy so session cookies are first-party . WebSockets go direct to NEXT_PUBLIC_API_URL.
  async rewrites() { return [{ source: '/sm-api/:path*', destination: `${proxyTarget}/:path*` }]; },
  // Personal pay links: okxmoney.ink/@name opens that person's pay page.
  async redirects() { return [
    { source: '/:path*', has: [{ type: 'host', value: 'okxmoney.ink' }], destination: 'https://www.okxmoney.ink/:path*', permanent: true },
    // The airdrop runs on the test-money app, so the real-money site sends people there.
    ...(testApp ? [{ source: '/airdrop', destination: `${testApp}/airdrop`, permanent: false }, { source: '/app/airdrop', destination: `${testApp}/app/airdrop`, permanent: false }] : []),
    { source: '/@:handle', destination: '/tip/:handle', permanent: false },
  ]; },
  eslint: { ignoreDuringBuilds: true },
  async headers() {
    return [{ source: '/:path*', headers: [
      { key: 'Content-Security-Policy', value: csp },
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
      { key: 'X-Frame-Options', value: 'DENY' },
      // Only the main site should show up in search.
      ...(process.env.NEXT_PUBLIC_NOINDEX === 'true' ? [{ key: 'X-Robots-Tag', value: 'noindex, nofollow' }] : []),
    ] }];
  },
};
export default config;
