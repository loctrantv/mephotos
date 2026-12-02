import type { ReactNode } from 'react';

interface Props {
  title: ReactNode;
  subtitle?: ReactNode;
  badge?: ReactNode;
  leading?: ReactNode;
  actions?: ReactNode;
  className?: string;
}

export function PageHeader({
  title,
  subtitle,
  badge,
  leading,
  actions,
  className = '',
}: Props) {
  return (
    <div
      className={`mb-5 sm:mb-6 flex flex-col sm:flex-row sm:items-end justify-between gap-3 sm:gap-4 select-none ${className}`}
    >
      <div className="flex items-start gap-3 min-w-0">
        {leading && <div className="shrink-0 mt-0.5">{leading}</div>}
        <div className="min-w-0">
          {badge && <div className="mb-1.5">{badge}</div>}
          <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-50 truncate">
            {title}
          </h1>
          {subtitle && (
            <p className="mt-0.5 text-sm text-zinc-500 dark:text-zinc-400">
              {subtitle}
            </p>
          )}
        </div>
      </div>
      {actions && (
        <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>
      )}
    </div>
  );
}
