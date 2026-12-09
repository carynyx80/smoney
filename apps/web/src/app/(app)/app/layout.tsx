import type { Metadata } from 'next';
import { AppShell } from '@/components/app/AppShell';
import '@/components/app/app.css';

export const metadata: Metadata = { title: 'Smoney', robots: { index: false } };

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return <AppShell>{children}</AppShell>;
}
