import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { Loader2 } from 'lucide-react';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'subtle';
type Size = 'xs' | 'sm' | 'md' | 'lg' | 'icon';

interface Props extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  loading?: boolean;
  leftIcon?: ReactNode;
  rightIcon?: ReactNode;
}

const variantClasses: Record<Variant, string> = {
  primary:
    'bg-blue-600 text-white shadow-sm shadow-blue-600/25 hover:bg-blue-500 active:bg-blue-700 border border-blue-500/40',
  secondary:
    'bg-white text-zinc-800 border border-zinc-200/90 hover:bg-zinc-100 dark:bg-white/[0.06] dark:text-zinc-100 dark:border-white/[0.1] dark:hover:bg-white/[0.11]',
  subtle:
    'bg-zinc-100 text-zinc-700 hover:bg-zinc-200/80 dark:bg-white/[0.05] dark:text-zinc-200 dark:hover:bg-white/[0.1] border border-transparent',
  ghost:
    'bg-transparent text-zinc-600 hover:bg-zinc-200/60 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-white/[0.08] dark:hover:text-white border border-transparent',
  danger:
    'bg-red-500/12 text-red-600 dark:text-red-300 border border-red-500/25 hover:bg-red-500/20',
};

const sizeClasses: Record<Size, string> = {
  xs: 'h-8 px-3 text-xs rounded-xl gap-1.5',
  sm: 'h-9 px-3.5 text-[13px] rounded-xl gap-1.5',
  md: 'h-10.5 px-4 text-sm rounded-xl gap-2',
  lg: 'h-12 px-6 text-[15px] rounded-2xl gap-2',
  icon: 'h-9.5 w-9.5 p-0 rounded-xl justify-center',
};

export function Button({
  variant = 'primary',
  size = 'md',
  loading = false,
  leftIcon,
  rightIcon,
  disabled,
  className = '',
  children,
  type = 'button',
  ...rest
}: Props) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      className={`inline-flex items-center justify-center font-medium select-none transition-all duration-150 active:scale-[0.97] disabled:opacity-45 disabled:pointer-events-none cursor-pointer ${variantClasses[variant]} ${sizeClasses[size]} ${className}`}
      {...rest}
    >
      {loading ? <Loader2 className="h-4 w-4 animate-spin shrink-0" /> : leftIcon}
      {children}
      {!loading && rightIcon}
    </button>
  );
}
