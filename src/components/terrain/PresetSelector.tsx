'use client';

import { Button } from '@/components/ui/button';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { QUALITY_PRESETS, type PresetId } from '@/lib/constants';

type PresetSelectorProps = {
  preset: PresetId;
  onChange: (preset: PresetId) => void;
  variant?: 'console' | 'compact';
};

export function PresetSelector({
  preset,
  onChange,
  variant = 'console',
}: PresetSelectorProps) {
  return (
    <TooltipProvider delayDuration={150}>
      <div
        className={
          variant === 'compact'
            ? 'flex rounded-md border border-stone-800 bg-stone-950/80 p-0.5 backdrop-blur-md'
            : 'flex flex-wrap gap-2'
        }
      >
        {QUALITY_PRESETS.map((p) => {
          const active = preset === p.id;
          return (
            <Tooltip key={p.id}>
              <TooltipTrigger asChild>
                {variant === 'compact' ? (
                  <button
                    type="button"
                    onClick={() => onChange(p.id)}
                    aria-pressed={active}
                    className={`rounded px-2.5 py-1 font-mono text-xs transition-colors ${
                      active
                        ? 'bg-emerald-500 font-bold text-black'
                        : 'text-stone-400 hover:text-stone-200'
                    }`}
                  >
                    {p.label.toUpperCase()}
                  </button>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => onChange(p.id)}
                    aria-pressed={active}
                    className={`h-9 min-w-16 font-mono text-xs ${
                      active
                        ? 'border-emerald-500 bg-emerald-500 text-stone-950 hover:bg-emerald-400'
                        : 'border-stone-700 bg-stone-950 text-stone-300 hover:bg-stone-800 hover:text-emerald-300'
                    }`}
                  >
                    {p.label.toUpperCase()}
                  </Button>
                )}
              </TooltipTrigger>
              <TooltipContent className="border border-stone-700 bg-stone-900 font-mono text-[11px] text-stone-200">
                {p.resScale}× res · {p.marchSteps} march · {p.shadowSteps} shadow — {p.note}
              </TooltipContent>
            </Tooltip>
          );
        })}
      </div>
    </TooltipProvider>
  );
}
