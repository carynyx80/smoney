import { Reveal } from '@/components/ui/Reveal';
import type { ReactNode } from 'react';

export function SectionHeading({ eyebrow, title, lead, center = false, id }: { eyebrow?: string; title: ReactNode; lead?: ReactNode; center?: boolean; id?: string }) {
  return (
    <div className={center ? 'mx-auto max-w-[720px] text-center' : 'max-w-[720px]'}>
      {eyebrow && <Reveal><p className="mono-label mb-4">{eyebrow}</p></Reveal>}
      <Reveal delay={0.06}><h2 id={id} className="mk-h2">{title}</h2></Reveal>
      {lead && <Reveal delay={0.12}><p className={`mk-lead mt-5 ${center ? 'mx-auto' : ''}`}>{lead}</p></Reveal>}
    </div>
  );
}
