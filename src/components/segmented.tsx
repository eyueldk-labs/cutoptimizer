import type { ReactNode } from 'react';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

export interface SegmentedOption<T extends string> {
  value: T;
  label: ReactNode;
  tooltip?: string;
}

/** A single-choice switch: a shadcn ToggleGroup that can never be left empty. */
export function Segmented<T extends string>({
  value,
  onValueChange,
  options,
  className,
  ...aria
}: {
  value: T;
  onValueChange: (value: T) => void;
  options: SegmentedOption<T>[];
  className?: string;
  'aria-label'?: string;
  'aria-labelledby'?: string;
}) {
  return (
    <ToggleGroup
      type="single"
      value={value}
      onValueChange={(v) => v && onValueChange(v as T)}
      className={cn('rounded-lg border border-input bg-field p-0.5', className)}
      {...aria}
    >
      {options.map((o) => {
        const item = (
          <ToggleGroupItem
            key={o.value}
            value={o.value}
            className={cn(
              'h-7 flex-1 px-2.5 text-subtle-foreground hover:bg-muted hover:text-foreground',
              'data-[spacing=0]:rounded-md data-[spacing=0]:first:rounded-md data-[spacing=0]:last:rounded-md',
              'aria-checked:bg-primary aria-checked:text-primary-foreground aria-checked:hover:bg-primary aria-checked:hover:text-primary-foreground',
              'touch:h-11 touch:min-w-11',
            )}
          >
            {o.label}
          </ToggleGroupItem>
        );
        return o.tooltip ? (
          <Tooltip key={o.value}>
            <TooltipTrigger asChild>{item}</TooltipTrigger>
            <TooltipContent>{o.tooltip}</TooltipContent>
          </Tooltip>
        ) : item;
      })}
    </ToggleGroup>
  );
}
