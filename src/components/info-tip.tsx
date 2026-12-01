import type { ReactNode } from 'react';
import { Info } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';

/** An ⓘ button that explains a term. A popover, not a tooltip, so a tap opens it on a phone too. */
export function InfoTip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Popover>
      <PopoverTrigger
        className="info-tip inline-grid size-5 shrink-0 place-items-center rounded-full text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring touch:size-11"
        aria-label={`About ${label}`}
      >
        <Info className="size-3.5" aria-hidden="true" />
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 text-[13px] leading-[1.45]">
        {children}
      </PopoverContent>
    </Popover>
  );
}

export function Terms({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="m-0 grid gap-2">
      {items.map(([term, text]) => (
        <div key={term}>
          <dt className="font-semibold">{term}</dt>
          <dd className="m-0 text-muted-foreground">{text}</dd>
        </div>
      ))}
    </dl>
  );
}
