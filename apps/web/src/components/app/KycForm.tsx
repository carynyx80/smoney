'use client';
import { useState } from 'react';
import { z } from 'zod';
import { BLOCKED_COUNTRIES } from '@okxmoney/shared';
import { api } from '@/lib/api';
import { mutate } from '@/lib/hooks';
import { SelectField, TextField, InlineError, Notice } from './primitives';
import { COUNTRIES } from './countries';

const schema = z.object({
  firstName: z.string().trim().min(1, 'Enter your first name').max(60),
  lastName: z.string().trim().min(1, 'Enter your last name').max(60),
  dob: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick your date of birth').refine((d) => {
    const age = (Date.now() - new Date(d).getTime()) / (365.25 * 86400000);
    return age >= 18 && age < 120;
  }, 'You need to be 18 or older'),
  country: z.string().length(2, 'Pick your country').refine((c) => !(BLOCKED_COUNTRIES as readonly string[]).includes(c), "We can't serve this country yet"),
  addressLine: z.string().trim().min(5, 'Enter your home address').max(200),
});
type Form = z.infer<typeof schema>;

/** The 2-minute in-app ID check. Used by Card ("Get my card") and Cash Out (kyc_required). */
export function KycForm({ onDone, submitLabel = 'Verify and continue', intro }: { onDone: (result: any) => void; submitLabel?: string; intro?: React.ReactNode }) {
  const [form, setForm] = useState<Form>({ firstName: '', lastName: '', dob: '', country: '', addressLine: '' });
  const [errors, setErrors] = useState<Partial<Record<keyof Form, string>>>({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const set = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const r = schema.safeParse(form);
    if (!r.success) {
      const fe: Partial<Record<keyof Form, string>> = {};
      for (const i of r.error.issues) fe[i.path[0] as keyof Form] ??= i.message;
      setErrors(fe);
      return;
    }
    setErrors({});
    setBusy(true);
    setErr(null);
    try {
      await api('/v1/kyc/start', { method: 'POST', body: {} }).catch(() => null);
      const res = await api('/v1/kyc/submit', { method: 'POST', body: r.data });
      mutate('/v1/me');
      mutate('/v1/kyc');
      mutate('/v1/card');
      onDone(res);
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'Something went wrong');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-4">
      {intro ?? <p className="text-sm text-[var(--muted)]">Takes about 2 minutes. Our card and cash-out partners need to know who you are. We only ask once.</p>}
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField label="First name" autoComplete="given-name" value={form.firstName} onChange={set('firstName')} error={errors.firstName} />
        <TextField label="Last name" autoComplete="family-name" value={form.lastName} onChange={set('lastName')} error={errors.lastName} />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField label="Date of birth" type="date" autoComplete="bday" value={form.dob} onChange={set('dob')} error={errors.dob} max={new Date().toISOString().slice(0, 10)} />
        <SelectField label="Country" value={form.country} onChange={set('country')} error={errors.country} autoComplete="country">
          <option value="">Choose…</option>
          {COUNTRIES.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
        </SelectField>
      </div>
      <TextField label="Home address" autoComplete="street-address" placeholder="Street, city, postcode" value={form.addressLine} onChange={set('addressLine')} error={errors.addressLine} />
      <Notice>Your details go to our licensed ID partner. Okxmoney never shows them to people you pay.</Notice>
      <InlineError>{err}</InlineError>
      <button type="submit" className="btn btn-primary btn-lg w-full" disabled={busy}>{busy ? 'Checking…' : submitLabel}</button>
    </form>
  );
}
