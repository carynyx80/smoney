import type { Metadata, Viewport } from 'next';
import localFont from 'next/font/local';
import { Hanken_Grotesk, Instrument_Serif } from 'next/font/google';
import './globals.css';

const body = Hanken_Grotesk({ subsets: ['latin'], weight: ['400', '500', '600', '700'], variable: '--font-body', display: 'swap' });
const serif = Instrument_Serif({ subsets: ['latin'], weight: '400', style: ['normal', 'italic'], variable: '--font-serif', display: 'swap' });
const geistMono = localFont({
  src: [
    { path: './fonts/geist-mono-latin-400-normal.woff2', weight: '400', style: 'normal' },
    { path: './fonts/geist-mono-latin-500-normal.woff2', weight: '500', style: 'normal' },
  ],
  variable: '--font-geist-mono',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'Okxmoney: Pay anyone by their @',
  description: 'Paste a username. Send money. Okxmoney lets you pay anyone by their social handle, cash out to almost any bank, and spend with a virtual Mastercard.',
  icons: {
    icon: [
      { url: '/favicon.ico', sizes: 'any' },
      { url: '/favicon-32.png', type: 'image/png', sizes: '32x32' },
      { url: '/icon-192.png', type: 'image/png', sizes: '192x192' },
    ],
    apple: { url: '/apple-touch-icon.png', sizes: '180x180' },
  },
  openGraph: { images: [{ url: '/icon-512.png', width: 512, height: 512, alt: 'Okxmoney' }] },
  twitter: { card: 'summary', site: '@okxmoneyink', creator: '@okxmoneyink' },
  metadataBase: new URL(process.env.NEXT_PUBLIC_WEB_URL ?? 'http://localhost:3000'),
};
export const viewport: Viewport = { themeColor: '#0b0a09', width: 'device-width', initialScale: 1, viewportFit: 'cover' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${body.variable} ${serif.variable} ${geistMono.variable}`}>
      <body>{children}</body>
    </html>
  );
}
