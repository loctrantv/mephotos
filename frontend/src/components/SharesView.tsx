import { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Eye,
  ExternalLink,
  Globe,
  Link2,
  Lock,
  MapPinOff,
  Trash2,
} from 'lucide-react';
import { api } from '../lib/api';
import { getCached, setCached, useDelayedLoading } from '../lib/cache';
import { formatDateTime } from '../lib/format';
import type { ShareLink } from '../types/api';
import { Button, PageHeader, useConfirm, useToast } from './ui';

interface Props {
  publicBaseUrl?: string | null;
}

export function SharesView({ publicBaseUrl }: Props) {
  const confirm = useConfirm();
  const toast = useToast();
  const cachedShares = getCached<ShareLink[]>('shares');
  const [shares, setShares] = useState<ShareLink[]>(cachedShares ?? []);
  const [loading, setLoading] = useState(!cachedShares);
  const [hydrated, setHydrated] = useState(Boolean(cachedShares));
  const showSkeleton = useDelayedLoading(loading && !hydrated, 220);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const base = (publicBaseUrl || window.location.origin).replace(/\/$/, '');

  async function refresh() {
    setLoading(true);
    try {
      const list = await api.listShares();
      setShares(list);
      setCached('shares', list);
    } finally {
      setLoading(false);
      setHydrated(true);
    }
  }

  useEffect(() => {
    refresh();
  }, []);

  async function handleCopy(link: ShareLink) {
    await navigator.clipboard.writeText(`${base}/s/${link.token}`);
    setCopiedId(link.id);
    toast.success('Đã sao chép liên kết chia sẻ');
    setTimeout(() => setCopiedId(null), 1800);
  }

  async function handleRevoke(id: string) {
    const ok = await confirm({
      title: 'Thu hồi liên kết chia sẻ?',
      description: 'Người đã nhận đường dẫn này sẽ lập tức không thể xem hoặc tải ảnh nữa.',
      confirmLabel: 'Thu hồi',
      variant: 'danger',
    });
    if (!ok) return;
    await api.deleteShare(id);
    setShares((prev) => prev.filter((s) => s.id !== id));
    toast.info('Đã thu hồi liên kết chia sẻ');
  }

  return (
    <div className="animate-page-in h-full overflow-y-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-6 select-none">
      <PageHeader
        title="Liên kết chia sẻ"
        subtitle="Quản lý các link chia sẻ ảnh & album công khai hoặc bảo vệ bằng mật khẩu"
      />

      {showSkeleton ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-32 rounded-3xl bg-zinc-200 dark:bg-zinc-900 animate-pulse" />
          ))}
        </div>
      ) : hydrated && shares.length === 0 ? (
        <div className="mt-20 flex flex-col items-center text-center">
          <div className="flex h-16 w-16 items-center justify-center rounded-3xl bg-zinc-200/70 dark:bg-white/[0.05] text-zinc-400">
            <Link2 className="h-8 w-8" />
          </div>
          <h3 className="mt-4 text-base font-semibold">Chưa có liên kết chia sẻ nào</h3>
          <p className="mt-1 max-w-md text-sm text-zinc-500">
            Mở một bức ảnh hoặc Album bất kỳ và nhấn nút Chia sẻ để tạo link đẹp gửi cho bạn bè.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-4">
            {shares.map((link) => {
              const url = `${base}/s/${link.token}`;
              const privacyLabel =
                link.privacy === 'protected'
                  ? 'Có mật khẩu'
                  : link.privacy === 'public'
                    ? 'Công khai'
                    : 'Có liên kết';
              const targetLabel = link.target_type === 'album' ? 'Album' : 'Ảnh / Video';
              return (
                <div
                  key={link.id}
                  className="flex flex-col justify-between gap-3 rounded-3xl border border-zinc-200/80 dark:border-white/[0.08] bg-white dark:bg-zinc-900/65 p-4 shadow-sm hover:shadow-md transition"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="inline-flex items-center gap-1 rounded-full bg-blue-500/12 px-2.5 py-0.5 text-[11px] font-semibold text-blue-600 dark:text-blue-400">
                          {link.privacy === 'protected' ? (
                            <Lock className="h-3 w-3" />
                          ) : link.privacy === 'public' ? (
                            <Globe className="h-3 w-3" />
                          ) : (
                            <Link2 className="h-3 w-3" />
                          )}
                          {privacyLabel}
                        </span>
                        <span className="text-[11px] font-medium text-zinc-500">
                          {targetLabel}
                        </span>
                      {link.strip_gps && (
                        <span className="inline-flex items-center gap-1 text-[11px] text-emerald-500">
                          <MapPinOff className="h-3 w-3" /> Ẩn GPS
                        </span>
                      )}
                    </div>
                    <a
                      href={url}
                      target="_blank"
                      rel="noreferrer"
                      className="mt-2 block truncate font-mono text-xs text-zinc-700 dark:text-zinc-200 hover:text-blue-400 select-text"
                    >
                      {url}
                    </a>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <Button
                      variant="secondary"
                      size="icon"
                      onClick={() => handleCopy(link)}
                      aria-label="Sao chép liên kết"
                    >
                      {copiedId === link.id ? (
                        <Check className="h-4 w-4 text-emerald-500" />
                      ) : (
                        <Copy className="h-4 w-4" />
                      )}
                    </Button>
                    <a
                      href={url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-zinc-200/90 dark:border-white/[0.1] bg-white dark:bg-white/[0.06] text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-white/[0.11] transition"
                      aria-label="Mở trang chia sẻ"
                    >
                      <ExternalLink className="h-4 w-4" />
                    </a>
                    <Button
                      variant="danger"
                      size="icon"
                      onClick={() => handleRevoke(link.id)}
                      aria-label="Thu hồi liên kết"
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </div>

                <div className="flex items-center justify-between border-t border-zinc-200/70 dark:border-white/[0.06] pt-2.5 text-[11px] text-zinc-500">
                  <span className="inline-flex items-center gap-1">
                    <Eye className="h-3.5 w-3.5" /> {link.view_count} lượt xem
                  </span>
                  <span>
                    {link.expires_at
                      ? `Hết hạn: ${formatDateTime(link.expires_at)}`
                      : `Tạo lúc: ${formatDateTime(link.created_at)}`}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
