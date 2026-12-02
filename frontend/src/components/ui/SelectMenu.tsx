import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Check, ChevronDown } from 'lucide-react';

export interface SelectOption<T extends string = string> {
  value: T;
  label: string;
  description?: string;
  icon?: ReactNode;
}

interface Props<T extends string = string> {
  label?: string;
  value: T;
  options: SelectOption<T>[];
  placeholder?: string;
  onChange: (value: T) => void;
  surface?: 'default' | 'dark';
  disabled?: boolean;
}

export function SelectMenu<T extends string = string>({
  label,
  value,
  options,
  placeholder = 'Chọn...',
  onChange,
  surface = 'default',
  disabled = false,
}: Props<T>) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  const selected = options.find((o) => o.value === value);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const triggerCls =
    surface === 'dark'
      ? 'bg-zinc-950/80 text-white border-white/[0.1] hover:border-white/[0.2]'
      : 'bg-zinc-100/80 dark:bg-zinc-950/75 text-zinc-900 dark:text-white border-zinc-200/90 dark:border-white/[0.1] hover:border-zinc-300 dark:hover:border-white/[0.2]';

  const menuCls =
    surface === 'dark'
      ? 'bg-zinc-900/95 border-white/[0.12] text-zinc-100'
      : 'bg-white/95 dark:bg-zinc-900/95 border-zinc-200/90 dark:border-white/[0.12] text-zinc-900 dark:text-zinc-100';

  return (
    <div ref={rootRef} className="relative w-full select-none">
      {label && (
        <span className="mb-1.5 block text-[13px] font-medium text-zinc-500 dark:text-zinc-400">
          {label}
        </span>
      )}
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
        className={`flex h-11 w-full items-center justify-between gap-2 rounded-xl border px-3.5 text-left text-[15px] transition-all cursor-pointer disabled:opacity-45 ${triggerCls} ${
          open ? 'border-blue-500 ring-2 ring-blue-500/20' : ''
        }`}
      >
        <span className="flex items-center gap-2 min-w-0 truncate">
          {selected?.icon}
          <span className={selected ? 'truncate' : 'text-zinc-500 truncate'}>
            {selected ? selected.label : placeholder}
          </span>
        </span>
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-zinc-400 transition-transform duration-150 ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>

      {open && (
        <div
          className={`animate-popover-in absolute left-0 right-0 top-[calc(100%+6px)] z-50 max-h-60 overflow-y-auto rounded-2xl border p-1.5 shadow-2xl glass-panel ${menuCls}`}
        >
          {options.map((opt) => {
            const isSelected = opt.value === value;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => {
                  onChange(opt.value);
                  setOpen(false);
                }}
                className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-xs transition cursor-pointer ${
                  isSelected
                    ? 'bg-blue-600/15 text-blue-500 dark:text-blue-400 font-semibold'
                    : 'hover:bg-zinc-100 dark:hover:bg-white/[0.07]'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  {opt.icon && <span className="shrink-0">{opt.icon}</span>}
                  <div className="min-w-0">
                    <div className="truncate">{opt.label}</div>
                    {opt.description && (
                      <div className="text-[11px] font-normal text-zinc-500 truncate">
                        {opt.description}
                      </div>
                    )}
                  </div>
                </div>
                {isSelected && <Check className="h-3.5 w-3.5 shrink-0" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
