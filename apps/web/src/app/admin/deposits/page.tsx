'use client';
import { useState } from 'react';
import { CHAINS, getChain, HOME_CHAIN } from '@okxmoney/shared';
import { AdminTable, Mono } from '@/components/app/admin';
import { Card, InlineError, SectionTitle, StatusChip, Tabs, TextField, useToast } from '@/components/app/primitives';
import { api } from '@/lib/api';
import { mutate } from '@/lib/hooks';
import { dateTime, shortAddr, toAmountString, usd } from '@/lib/format';

type F = 'all' | 'confirming' | 'credited' | 'swept' | 'stuck';

export default function AdminDeposits() {
  const [f, setF] = useState<F>('all');
  const path = f === 'all' ? '/v1/admin/deposits' : `/v1/admin/deposits?status=${f}`;
  return (
    <div className="flex flex-col gap-5">
      <Tabs value={f} onChange={setF} size="sm" items={[{ value: 'all', label: 'All' }, { value: 'confirming', label: 'Confirming' }, { value: 'credited', label: 'Credited' }, { value: 'swept', label: 'Swept' }, { value: 'stuck', label: 'Stuck' }]} />
      <AdminTable<any>
        path={path}
        listKey="deposits"
        search
        empty="No deposits"
        cols={[
          { key: 'when', label: 'When', render: (d) => dateTime(d.createdAt) },
          { key: 'user', label: 'User', render: (d) => (d.userId ? <Mono title={d.userId}>{String(d.userId).slice(-8)}</Mono> : '—') },
          { key: 'net', label: 'Network', render: (d) => getChain(d.network)?.name ?? d.network },
          { key: 'tok', label: 'Token', render: (d) => d.token },
          { key: 'amt', label: 'Amount', className: 'text-right', render: (d) => <Mono>{usd(d.amount)}</Mono> },
          { key: 'tx', label: 'Tx', render: (d) => <Mono title={d.txHash}>{shortAddr(d.txHash ?? '', 6)}</Mono> },
          { key: 'conf', label: 'Conf.', render: (d) => <Mono>{d.confirmations ?? '—'}</Mono> },
          { key: 'status', label: 'Status', render: (d) => <StatusChip status={d.status} /> },
          { key: 'sweep', label: 'Sweep', render: (d) => (d.sweepTxHash ? <Mono title={d.sweepTxHash}>{shortAddr(d.sweepTxHash, 6)}</Mono> : <span className="text-[var(--muted-2)]">—</span>) },
        ]}
      />
      <SimulateDeposit />
    </div>
  );
}

function SimulateDeposit() {
  const [handle, setHandle] = useState('');
  const [network, setNetwork] = useState<string>(HOME_CHAIN.id);
  const [token, setToken] = useState('USDC');
  const [amount, setAmount] = useState('100');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const toast = useToast();
  const run = async (e: React.FormEvent) => {
    e.preventDefault();
    const a = toAmountString(amount);
    if (!a || !handle.trim() || reason.trim().length < 3) { setErr('Handle, amount and a reason are required'); return; }
    setBusy(true);
    setErr(null);
    try {
      await api('/v1/admin/deposits/simulate', { method: 'POST', body: { handle: handle.replace(/^@/, '').trim(), network, token, amount: a, reason: reason.trim() } });
      mutate('/v1/admin/deposits');
      toast('Simulated deposit created', 'success');
      setReason('');
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'Failed');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card as="form" onSubmit={run} className="flex flex-col gap-3">
      <SectionTitle>Simulate a deposit (paper mode)</SectionTitle>
      <div className="grid gap-3 sm:grid-cols-4">
        <TextField label="User handle" value={handle} onChange={(e) => setHandle(e.target.value)} />
        <div className="flex flex-col gap-1.5"><label className="text-[13px] font-medium" htmlFor="sim-net">Network</label><select id="sim-net" className="input" value={network} onChange={(e) => setNetwork(e.target.value)}>{CHAINS.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
        <div className="flex flex-col gap-1.5"><label className="text-[13px] font-medium" htmlFor="sim-tok">Token</label><select id="sim-tok" className="input" value={token} onChange={(e) => setToken(e.target.value)}><option>USDC</option><option>USDT</option></select></div>
        <TextField label="Amount" className="mono" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
      </div>
      <TextField label="Reason (audit log)" value={reason} onChange={(e) => setReason(e.target.value)} />
      <InlineError>{err}</InlineError>
      <button type="submit" className="btn btn-primary self-start" disabled={busy}>{busy ? 'Working…' : 'Simulate deposit'}</button>
    </Card>
  );
}
