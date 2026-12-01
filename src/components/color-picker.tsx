import { useState } from 'react';
import { Check } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { textColor } from '@/lib/drawing.js';
import { PALETTE } from '@/lib/model.js';
import { cn } from '@/lib/utils';

const NAMES = ['Blue', 'Orange', 'Green', 'Pink', 'Lavender', 'Yellow', 'Teal', 'Tan', 'Sky', 'Coral', 'Lime', 'Mauve'];

/** The piece's letter swatch. It opens a Popover of palette colours, with the browser's colour input as a fallback for any other colour. */
export function ColorPicker({ id, color, code, name, onPick, className }: {
  id: string;
  color: string;
  code: string;
  name: string;
  onPick: (color: string, close: boolean) => void;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const custom = !PALETTE.includes(color);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <button
              type="button"
              id={id}
              aria-label={`Colour for ${name}`}
              className={cn(
                'swatch grid cursor-pointer place-items-center rounded-md text-[13px] font-bold shadow-[inset_0_0_0_1px_rgb(0_0_0/0.22)] outline-none',
                'focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
                className,
              )}
              style={{ background: color, color: textColor(color) }}
            >
              <span aria-hidden="true">{code}</span>
            </button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent>Change colour</TooltipContent>
      </Tooltip>
      <PopoverContent align="start" className="w-auto p-2.5">
        <p className="mb-2 text-xs font-semibold text-muted-foreground">Colour for {name}</p>
        <div className="grid grid-cols-6 gap-1.5" role="group" aria-label="Colours">
          {PALETTE.map((c, i) => (
            <button
              key={c}
              type="button"
              aria-label={NAMES[i] ?? c}
              aria-pressed={c === color}
              onClick={() => {
                onPick(c, true);
                setOpen(false);
              }}
              className="grid size-8 place-items-center rounded-md shadow-[inset_0_0_0_1px_rgb(0_0_0/0.22)] outline-none hover:scale-105 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-popover touch:size-11"
              style={{ background: c, color: textColor(c) }}
            >
              {c === color && <Check className="size-4" aria-hidden="true" />}
            </button>
          ))}
        </div>
        <label className="mt-2.5 flex cursor-pointer items-center gap-2 rounded-md px-1 py-1 text-[13px] text-subtle-foreground hover:bg-muted touch:min-h-11">
          <span
            className={cn('relative grid size-6 place-items-center overflow-hidden rounded-md shadow-[inset_0_0_0_1px_rgb(0_0_0/0.22)] has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring', !custom && 'bg-[conic-gradient(#f87171,#facc15,#4ade80,#38bdf8,#a78bfa,#f87171)]')}
            style={custom ? { background: color } : undefined}
          >
            <input type="color" value={color} onChange={(e) => onPick(e.target.value, false)} className="absolute inset-0 size-full cursor-pointer opacity-0" />
          </span>
          Other colour…
        </label>
      </PopoverContent>
    </Popover>
  );
}
