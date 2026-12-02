import { useState, type InputHTMLAttributes, type ReactNode, type TextareaHTMLAttributes } from 'react';
import { Eye, EyeOff } from 'lucide-react';

interface TextFieldProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  hint?: string;
  error?: string;
  leftIcon?: ReactNode;
  rightSlot?: ReactNode;
  surface?: 'default' | 'dark';
}

export function TextField({
  label,
  hint,
  error,
  leftIcon,
  rightSlot,
  type = 'text',
  surface = 'default',
  className = '',
  ...rest
}: TextFieldProps) {
  const [showPwd, setShowPwd] = useState(false);
  const isPassword = type === 'password';
  const effectiveType = isPassword ? (showPwd ? 'text' : 'password') : type;

  const surfaceCls =
    surface === 'dark'
      ? 'bg-zinc-950/80 text-white placeholder-zinc-500 border-white/[0.1] hover:border-white/[0.18] focus-within:border-blue-500/80 focus-within:ring-2 focus-within:ring-blue-500/20'
      : 'bg-zinc-100/80 dark:bg-zinc-950/75 text-zinc-900 dark:text-white placeholder-zinc-400 dark:placeholder-zinc-500 border-zinc-200/90 dark:border-white/[0.1] hover:border-zinc-300 dark:hover:border-white/[0.18] focus-within:border-blue-500 focus-within:ring-2 focus-within:ring-blue-500/20';

  return (
    <div className="w-full">
      {label && (
        <label className="mb-1.5 block text-[13px] font-medium text-zinc-500 dark:text-zinc-400 select-none">
          {label}
        </label>
      )}
      <div
        className={`flex items-center gap-2.5 rounded-xl border px-3.5 transition-all duration-150 ${surfaceCls} ${
          error ? 'border-red-500/70 focus-within:border-red-500 focus-within:ring-red-500/20' : ''
        } ${className}`}
      >
        {leftIcon && <span className="text-zinc-400 shrink-0">{leftIcon}</span>}
        <input
          type={effectiveType}
          className="h-11 w-full bg-transparent text-[15px] outline-none"
          {...rest}
        />
        {isPassword && (
          <button
            type="button"
            tabIndex={-1}
            onClick={() => setShowPwd((v) => !v)}
            className="rounded-lg p-1 text-zinc-400 hover:text-zinc-200 transition cursor-pointer"
            aria-label={showPwd ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
          >
            {showPwd ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
          </button>
        )}
        {rightSlot}
      </div>
      {error ? (
        <p className="mt-1 text-[11px] text-red-400">{error}</p>
      ) : hint ? (
        <p className="mt-1 text-[11px] text-zinc-500">{hint}</p>
      ) : null}
    </div>
  );
}

interface TextAreaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: string;
  surface?: 'default' | 'dark';
}

export function TextArea({
  label,
  surface = 'default',
  className = '',
  ...rest
}: TextAreaProps) {
  const surfaceCls =
    surface === 'dark'
      ? 'bg-zinc-950/80 text-white placeholder-zinc-500 border-white/[0.1] hover:border-white/[0.18] focus:border-blue-500/80 focus:ring-2 focus:ring-blue-500/20'
      : 'bg-zinc-100/80 dark:bg-zinc-950/75 text-zinc-900 dark:text-white placeholder-zinc-400 dark:placeholder-zinc-500 border-zinc-200/90 dark:border-white/[0.1] hover:border-zinc-300 dark:hover:border-white/[0.18] focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20';

  return (
    <div className="w-full">
      {label && (
        <label className="mb-1.5 block text-xs font-medium text-zinc-500 dark:text-zinc-400 select-none">
          {label}
        </label>
      )}
      <textarea
        className={`w-full resize-none rounded-xl border px-3 py-2.5 text-sm outline-none transition-all duration-150 ${surfaceCls} ${className}`}
        {...rest}
      />
    </div>
  );
}
