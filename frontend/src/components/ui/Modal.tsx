import { useEffect, type ReactNode } from 'react';
import { X } from 'lucide-react';

interface Props {
  open: boolean;
  onClose: () => void;
  title?: string;
  subtitle?: string;
  maxWidthClass?: string;
  children: ReactNode;
}

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  maxWidthClass = 'max-w-md',
  children,
}: Props) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[70] flex items-end md:items-center justify-center bg-black/50 dark:bg-black/72 glass-panel p-0 md:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`animate-sheet-up md:animate-modal-in w-full ${maxWidthClass} max-h-[90dvh] overflow-y-auto rounded-t-[1.75rem] md:rounded-3xl border-t md:border border-zinc-200/90 dark:border-white/[0.1] bg-white/97 dark:bg-zinc-900/97 text-zinc-900 dark:text-zinc-100 px-5 pt-3 pb-[max(1.5rem,env(safe-area-inset-bottom))] md:p-6 shadow-2xl`}
      >
        {/* Mobile bottom-sheet grabber pill */}
        <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-zinc-300 dark:bg-white/20 md:hidden" />

        {(title || subtitle) && (
          <div className="mb-4 md:mb-5 flex items-start justify-between gap-3">
            <div className="min-w-0">
              {title && (
                <h3 className="font-display text-lg md:text-xl font-semibold text-zinc-900 dark:text-white">
                  {title}
                </h3>
              )}
              {subtitle && (
                <p className="mt-0.5 text-sm text-zinc-500 dark:text-zinc-400 truncate">
                  {subtitle}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={onClose}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-zinc-500 hover:bg-zinc-200/70 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-white/10 dark:hover:text-white active:scale-95 transition cursor-pointer"
              aria-label="Đóng"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}
        {children}
      </div>
    </div>
  );
}
