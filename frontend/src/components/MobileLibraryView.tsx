import {
  Archive,
  ChevronRight,
  CloudDownload,
  Compass,
  HardDrive,
  Heart,
  Link2,
  MapPin,
  Settings,
  Trash2,
  Users,
} from 'lucide-react';
import { formatBytes } from '../lib/format';
import type { UserPublic } from '../types/api';
import type { NavSection } from './AppShell';

interface Props {
  user: UserPublic;
  onNavigate: (section: NavSection) => void;
}

export function MobileLibraryView({ user, onNavigate }: Props) {
  const usedPct = Math.min(
    100,
    user.storage_quota > 0 ? Math.round((user.storage_used / user.storage_quota) * 100) : 0,
  );

  const quickCards: {
    id: NavSection;
    title: string;
    subtitle: string;
    icon: typeof Heart;
    accent: string;
  }[] = [
    {
      id: 'favorites',
      title: 'Yêu thích',
      subtitle: 'Ảnh đã thả tim',
      icon: Heart,
      accent: 'bg-rose-500/12 text-rose-500',
    },
    {
      id: 'people',
      title: 'Mọi người',
      subtitle: 'Nhận dạng gương mặt',
      icon: Users,
      accent: 'bg-indigo-500/12 text-indigo-500',
    },
    {
      id: 'places',
      title: 'Địa điểm',
      subtitle: 'Bản đồ & hành trình',
      icon: MapPin,
      accent: 'bg-emerald-500/12 text-emerald-500',
    },
    {
      id: 'shares',
      title: 'Chia sẻ',
      subtitle: 'Liên kết đã tạo',
      icon: Link2,
      accent: 'bg-sky-500/12 text-sky-500',
    },
  ];

  const utilityRows: {
    id: NavSection;
    title: string;
    subtitle: string;
    icon: typeof Archive;
    accent: string;
  }[] = [
    {
      id: 'google-photos',
      title: 'Đồng bộ Google Photos',
      subtitle: 'Nhập Takeout hoặc chọn trực tiếp',
      icon: CloudDownload,
      accent: 'bg-blue-500/12 text-blue-500',
    },
    {
      id: 'explore',
      title: 'Thiết bị & Thẻ',
      subtitle: 'Lọc theo máy ảnh, ống kính, thẻ',
      icon: Compass,
      accent: 'bg-amber-500/12 text-amber-500',
    },
    {
      id: 'archive',
      title: 'Lưu trữ',
      subtitle: 'Ảnh ẩn khỏi dòng thời gian chính',
      icon: Archive,
      accent: 'bg-zinc-500/12 text-zinc-600 dark:text-zinc-300',
    },
    {
      id: 'trash',
      title: 'Thùng rác',
      subtitle: 'Khôi phục hoặc xóa vĩnh viễn',
      icon: Trash2,
      accent: 'bg-red-500/12 text-red-500',
    },
    ...(user.role === 'admin'
      ? [
          {
            id: 'settings' as const,
            title: 'Cài đặt hệ thống',
            subtitle: 'Quản trị thư viện & AI',
            icon: Settings,
            accent: 'bg-violet-500/12 text-violet-500',
          },
        ]
      : []),
  ];

  return (
    <div className="animate-page-in h-full overflow-y-auto px-4 py-4 pb-8 space-y-6 select-none">
      <div>
        <h1 className="font-display text-2xl font-semibold">Thư viện</h1>
        <p className="mt-0.5 text-sm text-zinc-500 dark:text-zinc-400">
          Truy cập nhanh mọi bộ sưu tập và tiện ích của bạn
        </p>
      </div>

      {/* 2x2 Quick Collection Cards */}
      <div className="grid grid-cols-2 gap-3">
        {quickCards.map((card) => {
          const Icon = card.icon;
          return (
            <button
              key={card.id}
              type="button"
              onClick={() => onNavigate(card.id)}
              className="flex flex-col items-start gap-3 rounded-3xl border border-zinc-200/80 dark:border-white/[0.08] bg-white dark:bg-zinc-900/65 p-4 text-left shadow-sm active:scale-[0.97] transition cursor-pointer"
            >
              <div className={`flex h-11 w-11 items-center justify-center rounded-2xl ${card.accent}`}>
                <Icon className="h-5 w-5" />
              </div>
              <div className="min-w-0 w-full">
                <div className="text-[15px] font-semibold text-zinc-900 dark:text-zinc-100">
                  {card.title}
                </div>
                <div className="mt-0.5 truncate text-xs text-zinc-500 dark:text-zinc-400">
                  {card.subtitle}
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {/* Utilities & Sync List */}
      <div className="space-y-2">
        <div className="px-1 text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
          Tiện ích &amp; Quản lý
        </div>
        <div className="overflow-hidden rounded-3xl border border-zinc-200/80 dark:border-white/[0.08] bg-white dark:bg-zinc-900/65 divide-y divide-zinc-200/70 dark:divide-white/[0.06] shadow-sm">
          {utilityRows.map((row) => {
            const Icon = row.icon;
            return (
              <button
                key={row.id}
                type="button"
                onClick={() => onNavigate(row.id)}
                className="flex w-full items-center gap-3.5 px-4 py-3.5 text-left active:bg-zinc-100 dark:active:bg-white/[0.05] transition cursor-pointer"
              >
                <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl ${row.accent}`}>
                  <Icon className="h-5 w-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                    {row.title}
                  </div>
                  <div className="truncate text-xs text-zinc-500 dark:text-zinc-400">
                    {row.subtitle}
                  </div>
                </div>
                <ChevronRight className="h-4 w-4 shrink-0 text-zinc-400" />
              </button>
            );
          })}
        </div>
      </div>

      {/* Storage Card */}
      <div className="rounded-3xl border border-zinc-200/80 dark:border-white/[0.08] bg-white dark:bg-zinc-900/65 p-4 shadow-sm">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <HardDrive className="h-4 w-4 text-blue-500" />
            <span>Dung lượng lưu trữ</span>
          </div>
          <span className="text-xs font-semibold text-blue-600 dark:text-blue-400">{usedPct}%</span>
        </div>
        <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
          <div
            className="h-full rounded-full bg-gradient-to-r from-blue-500 to-indigo-500 transition-all duration-500"
            style={{ width: `${Math.max(usedPct, user.storage_used > 0 ? 3 : 0)}%` }}
          />
        </div>
        <div className="mt-1.5 text-xs text-zinc-500 dark:text-zinc-400">
          Đã dùng {formatBytes(user.storage_used)} trong {formatBytes(user.storage_quota)}
        </div>
      </div>
    </div>
  );
}
