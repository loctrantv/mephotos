import type { ReactNode } from 'react';

interface SwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  ariaLabel?: string;
}

export function Switch({ checked, onChange, disabled = false, ariaLabel }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors duration-200 ease-out focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/60 disabled:opacity-45 cursor-pointer ${
        checked ? 'bg-blue-600' : 'bg-zinc-300 dark:bg-zinc-700/90'
      }`}
    >
      <span
        className={`pointer-events-none inline-block h-5 w-5 rounded-full bg-white shadow-md transition-transform duration-200 ease-out ${
          checked ? 'translate-x-5' : 'translate-x-0'
        }`}
      />
    </button>
  );
}

interface SwitchRowProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  title: string;
  description?: string;
  icon?: ReactNode;
  surface?: 'default' | 'dark';
  compact?: boolean;
}

export function SwitchRow({
  checked,
  onChange,
  title,
  description,
  icon,
  surface = 'default',
  compact = false,
}: SwitchRowProps) {
  const surfaceCls =
    surface === 'dark'
      ? 'border-white/[0.07] bg-zinc-950/60 hover:bg-zinc-950/85 text-zinc-100'
      : 'border-zinc-200/80 dark:border-white/[0.07] bg-zinc-50 dark:bg-zinc-950/60 hover:bg-zinc-100/80 dark:hover:bg-zinc-950/85';

  return (
    <div
      onClick={() => onChange(!checked)}
      className={`flex items-center justify-between gap-3 rounded-2xl border transition select-none cursor-pointer ${
        compact ? 'px-3.5 py-2.5' : 'px-4 py-3'
      } ${surfaceCls}`}
    >
      <div className="flex items-center gap-3 min-w-0">
        {icon && <span className="shrink-0">{icon}</span>}
        <div className="min-w-0">
          <div className={compact ? 'text-[13px] font-medium' : 'text-[15px] font-medium'}>
            {title}
          </div>
          {description && (
            <div className="text-xs text-zinc-500 dark:text-zinc-400">{description}</div>
          )}
        </div>
      </div>
      <div onClick={(e) => e.stopPropagation()}>
        <Switch checked={checked} onChange={onChange} ariaLabel={title} />
      </div>
    </div>
  );
}
