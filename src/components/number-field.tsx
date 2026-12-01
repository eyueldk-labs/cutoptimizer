import { useState } from 'react';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

/** Turns what the field holds into the value the job stores. */
export type Reader = (n: number | null) => number | null;

export const readSize: Reader = (n) => (n !== null && n > 0 ? n : null);
export const readWhole: Reader = (n) => (n === null ? null : Number.isInteger(n) ? n : Number.NaN);
export const readMeasure: Reader = (n) => (n !== null && n >= 0 ? n : 0);

const numberOf = (text: string) => {
  if (text.trim() === '') return null;
  const n = Number(text);
  return Number.isFinite(n) ? n : null;
};
const show = (v: number | null) => (v === null || Number.isNaN(v) ? '' : String(v));

interface NumberFieldProps {
  id: string;
  label: string;
  value: number | null;
  read: Reader;
  onValue: (value: number | null) => void;
  integer?: boolean;
  unit?: string;
  placeholder?: string;
  title?: string;
  error?: { id: string } | null;
  describedBy?: string;
  /** `row`: label inside the box on a narrow panel. `inline`: the label sits outside, next to the box. */
  layout?: 'row' | 'inline';
  className?: string;
}

/**
 * A number box that keeps what the person typed ("1." or "0") while the job stores the parsed value,
 * and takes a new value when the job changes from elsewhere (units, a preset, Example, a share link).
 */
export function NumberField({ id, label, value, read, onValue, integer = false, unit, placeholder, title, error, describedBy, layout = 'row', className }: NumberFieldProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const text = draft !== null && Object.is(read(numberOf(draft)), value) ? draft : show(value);

  return (
    <div className={cn('num relative min-w-0', className)}>
      <label htmlFor={id} className={layout === 'row' ? 'num-label' : 'sr-only'}>{label}</label>
      <Input
        id={id}
        type="number"
        inputMode={integer ? 'numeric' : 'decimal'}
        min={0}
        step={integer ? 1 : 'any'}
        value={text}
        placeholder={placeholder}
        title={title}
        aria-invalid={error ? true : undefined}
        aria-errormessage={error?.id}
        aria-describedby={describedBy}
        className={cn('num-input', layout === 'inline' && unit && 'pr-[30px]')}
        onChange={(e) => {
          setDraft(e.target.value);
          onValue(read(numberOf(e.target.value)));
        }}
      />
      {unit && (
        <span className={cn('unit', layout === 'inline' && 'top-1/2 bottom-auto -translate-y-1/2')} aria-hidden="true">
          {unit}
        </span>
      )}
    </div>
  );
}
