import type { Metadata } from 'next';
import { AdminShell } from '@/components/app/admin';

export const metadata: Metadata = { title: 'Okxmoney Admin', robots: { index: false, follow: false } };

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return <AdminShell>{children}</AdminShell>;
}
