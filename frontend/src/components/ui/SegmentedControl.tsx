import type { ReactNode } from 'react';

export interface SegmentItem<T extends string = string> {
  value: T;
  label: string;
  icon?: ReactNode;
}

interface Props<T extends string = string> {
  value: T;
  options: SegmentItem<T>[];
  onChange: (value: T) => void;
  surface?: 'default' | 'dark';
}

export function SegmentedControl<T extends string = string>({
  value,
  options,
  onChange,
  surface = 'default',
}: Props<T>) {
  const trackCls =
    surface === 'dark'
      ? 'bg-zinc-950/90 border-white/[0.07]'
      : 'bg-zinc-200/75 dark:bg-zinc-950/80 border-zinc-200 dark:border-white/[0.07]';

  return (
    <div
      className={`grid gap-1 rounded-2xl border p-1 select-none ${trackCls}`}
      style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            onClick={() => onChange(opt.value)}
            className={`flex items-center justify-center gap-1.5 rounded-xl py-2 px-2.5 text-xs font-semibold transition-all duration-150 cursor-pointer ${
              active
                ? 'bg-white text-zinc-950 shadow-sm dark:bg-zinc-800 dark:text-white'
                : 'text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200'
            }`}
          >
            {opt.icon}
            <span className="truncate">{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}
