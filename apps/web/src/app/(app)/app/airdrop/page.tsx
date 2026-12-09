'use client';
import { PageHeader } from '@/components/app/primitives';
import { AirdropApp } from '@/components/airdrop/Airdrop';

export default function AppAirdropPage() {
  return (
    <>
      <PageHeader title="Airdrop" subtitle="Finish tasks with test money. The top 100 split $10,000 in USDC." />
      <AirdropApp />
    </>
  );
}
