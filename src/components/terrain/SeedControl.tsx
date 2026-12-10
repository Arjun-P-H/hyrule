'use client';

import { Dices } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

type SeedControlProps = {
  id?: string;
  seedText: string;
  onSeedChange: (value: string) => void;
  onRandomize: () => void;
  size?: 'sm' | 'default';
  inputClassName?: string;
  buttonClassName?: string;
};

export function SeedControl({
  id,
  seedText,
  onSeedChange,
  onRandomize,
  size = 'default',
  inputClassName,
  buttonClassName,
}: SeedControlProps) {
  const height = size === 'sm' ? 'h-8' : 'h-9';
  const iconSize = size === 'sm' ? 'size-3.5' : 'size-4';

  return (
    <div className="flex gap-2">
      <Input
        id={id}
        type="number"
        min={0}
        max={4294967295}
        value={seedText}
        onChange={(e) => onSeedChange(e.target.value)}
        aria-label="Terrain seed"
        className={cn(
          height,
          'border-stone-700 bg-stone-950 font-mono text-stone-200 focus-visible:ring-emerald-500/30',
          size === 'sm' ? 'text-xs' : 'w-40 text-sm',
          inputClassName,
        )}
      />
      <Button
        type="button"
        variant="outline"
        size="icon"
        onClick={onRandomize}
        aria-label="Random seed"
        title="Random seed"
        className={cn(
          height,
          size === 'sm' ? 'w-8 shrink-0' : 'w-9',
          'border-stone-700 bg-stone-950 text-stone-300 hover:bg-stone-800 hover:text-emerald-300',
          buttonClassName,
        )}
      >
        <Dices className={iconSize} />
      </Button>
    </div>
  );
}
