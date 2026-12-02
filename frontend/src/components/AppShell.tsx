import { useRef, useState, type ReactNode } from 'react';
import {
  Archive,
  Camera,
  ChevronLeft,
  CloudDownload,
  Compass,
  FolderHeart,
  Heart,
  ImagePlus,
  Images,
  LayoutGrid,
  Link2,
  LogOut,
  MapPin,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  Settings,
  Sparkles,
  Sun,
  Trash2,
  Upload,
  Users,
} from 'lucide-react';
import { formatBytes } from '../lib/format';
import type { UserPublic } from '../types/api';
import { Button, Modal, SwitchRow } from './ui';

export type NavSection =
  | 'photos'
  | 'search'
  | 'people'
  | 'places'
  | 'favorites'
  | 'albums'
  | 'explore'
  | 'shares'
  | 'google-photos'
  | 'archive'
  | 'trash'
  | 'settings'
  | 'library';

const LIBRARY_CHILD_SECTIONS = new Set<NavSection>([
  'favorites',
  'people',
  'places',
  'shares',
  'explore',
  'google-photos',
  'archive',
  'trash',
  'settings',
]);

interface Props {
  siteName: string;
  user: UserPublic;
  active: NavSection;
  onNavigate: (section: NavSection) => void;
  onTriggerUpload: () => void;
  onQuickUploadFiles?: (files: FileList | File[]) => void;
  activeUploadCount?: number;
  hideMobileBottomBar?: boolean;
  dark: boolean;
  onToggleTheme: () => void;
  onLogout: () => void;
  children: ReactNode;
}

interface NavItemDef {
  id: NavSection;
  label: string;
  icon: typeof Images;
  badge?: string;
}

export function AppShell({
  siteName,
  user,
  active,
  onNavigate,
  onTriggerUpload,
  onQuickUploadFiles,
  activeUploadCount = 0,
  hideMobileBottomBar = false,
  dark,
  onToggleTheme,
  onLogout,
  children,
}: Props) {
  const [accountSheetOpen, setAccountSheetOpen] = useState(false);
  const [uploadSheetOpen, setUploadSheetOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(
    () => localStorage.getItem('mephotos_sidebar_collapsed') === '1',
  );

  const mobileGalleryInputRef = useRef<HTMLInputElement>(null);
  const mobileCameraInputRef = useRef<HTMLInputElement>(null);

  const usedPct = Math.min(
    100,
    user.storage_quota > 0 ? Math.round((user.storage_used / user.storage_quota) * 100) : 0,
  );

  function toggleSidebar() {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      localStorage.setItem('mephotos_sidebar_collapsed', next ? '1' : '0');
      return next;
    });
  }

  // Unified 3-group navigation structure matching Mobile Library Hub
  const navGroups: { title: string; items: NavItemDef[] }[] = [
    {
      title: 'Thư viện',
      items: [
        { id: 'photos', label: 'Ảnh', icon: Images },
        { id: 'favorites', label: 'Yêu thích', icon: Heart },
        { id: 'albums', label: 'Albums', icon: FolderHeart },
      ],
    },
    {
      title: 'Khám phá',
      items: [
        { id: 'search', label: 'Tìm kiếm AI', icon: Search, badge: '⌘K' },
        { id: 'people', label: 'Mọi người', icon: Users },
        { id: 'places', label: 'Địa điểm', icon: MapPin },
        { id: 'explore', label: 'Thiết bị & Thẻ', icon: Compass },
      ],
    },
    {
      title: 'Tiện ích',
      items: [
        { id: 'shares', label: 'Chia sẻ', icon: Link2 },
        { id: 'google-photos', label: 'Google Photos', icon: CloudDownload },
        { id: 'archive', label: 'Lưu trữ', icon: Archive },
        { id: 'trash', label: 'Thùng rác', icon: Trash2 },
        ...(user.role === 'admin'
          ? [{ id: 'settings' as const, label: 'Cài đặt', icon: Settings }]
          : []),
      ],
    },
  ];

  const isLibraryChild = LIBRARY_CHILD_SECTIONS.has(active);

  function handleMobileFilesChosen(files: FileList | null) {
    if (!files || files.length === 0) return;
    setUploadSheetOpen(false);
    if (onQuickUploadFiles) {
      onQuickUploadFiles(files);
    } else {
      onTriggerUpload();
    }
    if (mobileGalleryInputRef.current) mobileGalleryInputRef.current.value = '';
    if (mobileCameraInputRef.current) mobileCameraInputRef.current.value = '';
  }

  return (
    <div className="flex h-[100dvh] w-screen overflow-hidden bg-zinc-50 text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100">
      {/* Desktop Left Navigation Rail (Collapsible & Grouped) */}
      <aside
        className={`hidden md:flex shrink-0 flex-col border-r border-zinc-200/80 dark:border-white/[0.06] bg-white/85 dark:bg-zinc-950/95 transition-[width] duration-200 ease-out select-none ${
          sidebarCollapsed ? 'w-[76px] px-2.5 py-4' : 'w-64 px-3.5 py-4'
        }`}
      >
        {/* Brand Row */}
        <div
          className={`flex items-center pb-4 ${
            sidebarCollapsed ? 'justify-center' : 'gap-3 px-2'
          }`}
        >
          <img src="/icon.svg" alt="Logo" className="h-9 w-9 shrink-0 rounded-xl shadow-sm" />
          {!sidebarCollapsed && (
            <span className="font-display truncate text-xl font-bold tracking-tight">
              {siteName}
            </span>
          )}
        </div>

        {/* Grouped Navigation */}
        <nav className="flex-1 space-y-4 overflow-y-auto no-scrollbar py-1">
          {navGroups.map((group) => (
            <div key={group.title} className="space-y-0.5">
              {!sidebarCollapsed ? (
                <div className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-zinc-400 dark:text-zinc-500">
                  {group.title}
                </div>
              ) : (
                <div className="mx-3 my-2 border-t border-zinc-200/70 dark:border-white/[0.06]" />
              )}

              {group.items.map((item) => {
                const Icon = item.icon;
                const isActive = active === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onNavigate(item.id)}
                    title={sidebarCollapsed ? item.label : undefined}
                    className={`group relative flex w-full items-center rounded-xl transition cursor-pointer ${
                      sidebarCollapsed
                        ? 'justify-center p-2.5'
                        : 'gap-3 px-3 py-2 text-[14px] font-medium'
                    } ${
                      isActive
                        ? 'bg-blue-500/12 text-blue-600 dark:bg-blue-500/16 dark:text-blue-400 font-semibold'
                        : 'text-zinc-600 hover:bg-zinc-200/60 dark:text-zinc-400 dark:hover:bg-white/[0.05] dark:hover:text-zinc-100'
                    }`}
                  >
                    {isActive && (
                      <span className="absolute left-0 top-1/2 -translate-y-1/2 h-5 w-1 rounded-r-full bg-blue-500" />
                    )}
                    <Icon className="h-[18px] w-[18px] shrink-0" />
                    {!sidebarCollapsed && (
                      <>
                        <span className="truncate flex-1 text-left">{item.label}</span>
                        {item.badge && (
                          <kbd className="rounded-md border border-zinc-200 dark:border-white/10 bg-zinc-100/80 dark:bg-white/[0.05] px-1.5 py-0.5 font-mono text-[10px] text-zinc-500 dark:text-zinc-400">
                            {item.badge}
                          </kbd>
                        )}
                      </>
                    )}
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        {/* Compact Storage Meter Footer */}
        <div
          className={`mt-3 rounded-2xl border border-zinc-200/80 dark:border-white/[0.06] bg-zinc-100/70 dark:bg-white/[0.03] ${
            sidebarCollapsed ? 'p-2 text-center' : 'p-3'
          }`}
          title={`${formatBytes(user.storage_used)} / ${formatBytes(user.storage_quota)} (${usedPct}%)`}
        >
          {sidebarCollapsed ? (
            <div className="space-y-1.5">
              <div className="text-[10px] font-semibold text-blue-600 dark:text-blue-400">
                {usedPct}%
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-blue-500 to-indigo-500"
                  style={{ width: `${Math.max(usedPct, user.storage_used > 0 ? 8 : 0)}%` }}
                />
              </div>
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between text-[11px] text-zinc-600 dark:text-zinc-400">
                <span>Dung lượng lưu trữ</span>
                <span className="font-semibold text-zinc-800 dark:text-zinc-200">{usedPct}%</span>
              </div>
              <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-blue-500 to-indigo-500 transition-all duration-500"
                  style={{ width: `${Math.max(usedPct, user.storage_used > 0 ? 3 : 0)}%` }}
                />
              </div>
              <div className="mt-1.5 text-[11px] text-zinc-500 dark:text-zinc-400">
                {formatBytes(user.storage_used)} / {formatBytes(user.storage_quota)}
              </div>
            </>
          )}
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="relative flex flex-1 flex-col min-w-0 overflow-hidden">
        {/* Desktop Unified Top Command Bar */}
        <header className="hidden md:flex h-15 shrink-0 items-center justify-between gap-4 border-b border-zinc-200/75 dark:border-white/[0.06] bg-white/85 dark:bg-zinc-950/88 glass-panel px-5 lg:px-6 select-none">
          <div className="flex items-center gap-3 flex-1 min-w-0">
            <button
              type="button"
              onClick={toggleSidebar}
              title={sidebarCollapsed ? 'Mở rộng thanh bên' : 'Thu gọn thanh bên'}
              aria-label={sidebarCollapsed ? 'Mở rộng thanh bên' : 'Thu gọn thanh bên'}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-zinc-500 hover:bg-zinc-200/70 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-white/[0.07] dark:hover:text-white active:scale-95 transition cursor-pointer"
            >
              {sidebarCollapsed ? (
                <PanelLeftOpen className="h-[18px] w-[18px]" />
              ) : (
                <PanelLeftClose className="h-[18px] w-[18px]" />
              )}
            </button>

            {/* Spotlight Search Pill */}
            <button
              type="button"
              onClick={() => onNavigate('search')}
              className={`group flex w-full max-w-md items-center gap-2.5 rounded-2xl border px-3.5 py-2 text-left text-sm transition cursor-pointer ${
                active === 'search'
                  ? 'border-blue-500/50 bg-blue-500/[0.06] text-blue-600 dark:text-blue-300'
                  : 'border-zinc-200/90 dark:border-white/[0.08] bg-zinc-100/70 dark:bg-white/[0.04] text-zinc-500 dark:text-zinc-400 hover:border-zinc-300 dark:hover:border-white/15 hover:bg-zinc-100 dark:hover:bg-white/[0.07]'
              }`}
            >
              <Search className="h-4 w-4 shrink-0 text-zinc-400 group-hover:text-blue-500 transition" />
              <span className="truncate flex-1">Tìm kiếm ảnh, người, địa điểm...</span>
              <kbd className="hidden lg:inline-flex items-center rounded-md border border-zinc-200 dark:border-white/10 bg-white/80 dark:bg-zinc-900 px-1.5 py-0.5 font-mono text-[10px] text-zinc-500 dark:text-zinc-400">
                Ctrl K
              </kbd>
            </button>
          </div>

          {/* Right Quick Actions & Account */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onTriggerUpload}
              className="cta-sheen inline-flex h-9 items-center gap-2 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 px-3.5 text-[13px] font-semibold text-white shadow-md shadow-blue-600/20 hover:from-blue-500 hover:to-indigo-500 active:scale-[0.98] transition cursor-pointer"
            >
              <Upload className="h-4 w-4" />
              <span>Tải lên</span>
              {activeUploadCount > 0 && (
                <span className="inline-flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-white/25 px-1 text-[11px] font-bold">
                  {activeUploadCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => onNavigate('google-photos')}
              title="Đồng bộ Google Photos"
              className={`flex h-9 w-9 items-center justify-center rounded-xl transition cursor-pointer ${
                active === 'google-photos'
                  ? 'bg-blue-500/15 text-blue-600 dark:text-blue-400'
                  : 'text-zinc-500 hover:bg-zinc-200/70 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-white/[0.07] dark:hover:text-white'
              }`}
            >
              <CloudDownload className="h-[18px] w-[18px]" />
            </button>

            <button
              type="button"
              onClick={onToggleTheme}
              title={dark ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối'}
              className="flex h-9 w-9 items-center justify-center rounded-xl text-zinc-500 hover:bg-zinc-200/70 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-white/[0.07] dark:hover:text-white transition cursor-pointer"
            >
              {dark ? <Sun className="h-[18px] w-[18px]" /> : <Moon className="h-[18px] w-[18px]" />}
            </button>

            <div className="mx-1 h-5 w-px bg-zinc-200 dark:bg-white/10" />

            <div className="flex items-center gap-2 rounded-full border border-zinc-200/80 dark:border-white/[0.08] bg-zinc-100/70 dark:bg-white/[0.04] pl-1 pr-2 py-1">
              <div className="flex h-7 w-7 items-center justify-center rounded-full bg-gradient-to-br from-blue-500 to-violet-600 text-xs font-bold text-white uppercase">
                {user.username.slice(0, 1)}
              </div>
              <span className="max-w-[110px] truncate text-xs font-semibold text-zinc-700 dark:text-zinc-200">
                {user.username}
              </span>
              <button
                type="button"
                onClick={onLogout}
                title="Đăng xuất"
                className="ml-0.5 rounded-full p-1 text-zinc-400 hover:bg-red-500/15 hover:text-red-500 transition cursor-pointer"
              >
                <LogOut className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </header>

        {/* Native-style Mobile Top Bar */}
        <header className="flex md:hidden items-center justify-between border-b border-zinc-200/75 dark:border-white/[0.06] bg-white/88 dark:bg-zinc-950/88 glass-panel px-4 pt-[max(0.65rem,env(safe-area-inset-top))] pb-2.5 select-none">
          {isLibraryChild ? (
            <button
              type="button"
              onClick={() => onNavigate('library')}
              className="flex items-center gap-1 -ml-1.5 rounded-xl px-2 py-1.5 text-sm font-semibold text-blue-600 dark:text-blue-400 active:scale-95 transition cursor-pointer"
            >
              <ChevronLeft className="h-5 w-5" />
              <span>Thư viện</span>
            </button>
          ) : (
            <div className="flex items-center gap-2.5 min-w-0">
              <img src="/icon.svg" alt="Logo" className="h-7 w-7 rounded-xl shadow-sm shrink-0" />
              <span className="font-display truncate text-lg font-bold tracking-tight">
                {siteName}
              </span>
            </div>
          )}

          <div className="flex items-center gap-1.5">
            {activeUploadCount > 0 && (
              <button
                type="button"
                onClick={onTriggerUpload}
                className="inline-flex items-center gap-1 rounded-full bg-blue-500/15 px-2.5 py-1 text-xs font-semibold text-blue-600 dark:text-blue-400 active:scale-95 transition"
              >
                <Upload className="h-3.5 w-3.5" />
                <span>{activeUploadCount}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={dark ? 'Chế độ sáng' : 'Chế độ tối'}
              className="flex h-9 w-9 items-center justify-center rounded-full text-zinc-600 dark:text-zinc-300 active:bg-zinc-200/70 dark:active:bg-white/10 transition cursor-pointer"
            >
              {dark ? <Sun className="h-4.5 w-4.5" /> : <Moon className="h-4.5 w-4.5" />}
            </button>
            <button
              type="button"
              onClick={() => setAccountSheetOpen(true)}
              aria-label="Tài khoản & dung lượng"
              className="flex h-9 w-9 items-center justify-center rounded-full bg-gradient-to-br from-blue-500 to-violet-600 text-xs font-bold text-white uppercase shadow-sm active:scale-95 transition cursor-pointer"
            >
              {user.username.slice(0, 1)}
            </button>
          </div>
        </header>

        <main className="relative flex-1 overflow-hidden">{children}</main>

        {/* Native 5-slot Mobile Bottom Tab Bar */}
        {!hideMobileBottomBar && (
          <nav className="flex md:hidden items-center justify-around border-t border-zinc-200/80 dark:border-white/[0.08] bg-white/92 dark:bg-zinc-950/92 glass-panel px-1.5 pt-1.5 pb-[max(0.45rem,env(safe-area-inset-bottom))] select-none">
            {[
              { id: 'photos' as const, label: 'Ảnh', icon: Images },
              { id: 'search' as const, label: 'Tìm kiếm', icon: Search },
            ].map(({ id, label, icon: Icon }) => {
              const isActive = active === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => onNavigate(id)}
                  className={`flex min-w-[58px] flex-col items-center gap-0.5 rounded-2xl px-2 py-1 text-[11px] font-medium active:scale-95 transition cursor-pointer ${
                    isActive
                      ? 'text-blue-600 dark:text-blue-400'
                      : 'text-zinc-500 dark:text-zinc-400'
                  }`}
                >
                  <span
                    className={`flex h-7 w-12 items-center justify-center rounded-full transition-colors ${
                      isActive ? 'bg-blue-500/14 dark:bg-blue-500/20' : ''
                    }`}
                  >
                    <Icon className="h-5 w-5" />
                  </span>
                  <span>{label}</span>
                </button>
              );
            })}

            {/* Center Elevated Quick Upload FAB */}
            <button
              type="button"
              onClick={() => setUploadSheetOpen(true)}
              className="relative -mt-2 flex h-12 w-12 items-center justify-center rounded-full bg-gradient-to-tr from-blue-600 to-indigo-600 text-white shadow-lg shadow-blue-600/35 active:scale-90 transition cursor-pointer"
              aria-label="Tải ảnh lên"
            >
              <Plus className="h-6 w-6" />
              {activeUploadCount > 0 && (
                <span className="absolute -top-0.5 -right-0.5 flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-emerald-500 px-1 text-[10px] font-bold text-white ring-2 ring-white dark:ring-zinc-950">
                  {activeUploadCount}
                </span>
              )}
            </button>

            {[
              { id: 'albums' as const, label: 'Albums', icon: FolderHeart, match: active === 'albums' },
              {
                id: 'library' as const,
                label: 'Thư viện',
                icon: LayoutGrid,
                match: active === 'library' || isLibraryChild,
              },
            ].map(({ id, label, icon: Icon, match }) => (
              <button
                key={id}
                type="button"
                onClick={() => onNavigate(id)}
                className={`flex min-w-[58px] flex-col items-center gap-0.5 rounded-2xl px-2 py-1 text-[11px] font-medium active:scale-95 transition cursor-pointer ${
                  match
                    ? 'text-blue-600 dark:text-blue-400'
                    : 'text-zinc-500 dark:text-zinc-400'
                }`}
              >
                <span
                  className={`flex h-7 w-12 items-center justify-center rounded-full transition-colors ${
                    match ? 'bg-blue-500/14 dark:bg-blue-500/20' : ''
                  }`}
                >
                  <Icon className="h-5 w-5" />
                </span>
                <span>{label}</span>
              </button>
            ))}
          </nav>
        )}
      </div>

      {/* Hidden Native Mobile File & Camera Pickers */}
      <input
        ref={mobileGalleryInputRef}
        type="file"
        multiple
        accept="image/*,video/*"
        className="hidden"
        onChange={(e) => handleMobileFilesChosen(e.target.files)}
      />
      <input
        ref={mobileCameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => handleMobileFilesChosen(e.target.files)}
      />

      {/* Mobile Quick Upload Bottom Sheet */}
      <Modal
        open={uploadSheetOpen}
        onClose={() => setUploadSheetOpen(false)}
        title="Thêm vào thư viện"
        subtitle="Tải lên giữ nguyên chất lượng gốc"
      >
        <div className="space-y-2.5">
          <button
            type="button"
            onClick={() => mobileGalleryInputRef.current?.click()}
            className="flex w-full items-center gap-3.5 rounded-2xl border border-blue-500/25 bg-blue-500/10 px-4 py-3.5 text-left active:scale-[0.98] transition cursor-pointer"
          >
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-blue-600 text-white shadow-md shadow-blue-600/25">
              <ImagePlus className="h-5 w-5" />
            </div>
            <div>
              <div className="text-[15px] font-semibold text-zinc-900 dark:text-white">
                Chọn ảnh &amp; video từ máy
              </div>
              <div className="text-xs text-zinc-500 dark:text-zinc-400">
                Chọn nhiều ảnh/video cùng lúc từ thư viện điện thoại
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => mobileCameraInputRef.current?.click()}
            className="flex w-full items-center gap-3.5 rounded-2xl border border-zinc-200/80 dark:border-white/[0.08] bg-zinc-50 dark:bg-zinc-950/60 px-4 py-3.5 text-left active:scale-[0.98] transition cursor-pointer"
          >
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
              <Camera className="h-5 w-5" />
            </div>
            <div>
              <div className="text-[15px] font-semibold text-zinc-900 dark:text-white">
                Chụp ảnh trực tiếp
              </div>
              <div className="text-xs text-zinc-500 dark:text-zinc-400">
                Mở máy ảnh và lưu thẳng vào thư viện riêng
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              setUploadSheetOpen(false);
              onTriggerUpload();
            }}
            className="flex w-full items-center gap-3.5 rounded-2xl border border-zinc-200/80 dark:border-white/[0.08] bg-zinc-50 dark:bg-zinc-950/60 px-4 py-3.5 text-left active:scale-[0.98] transition cursor-pointer"
          >
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-violet-500/15 text-violet-600 dark:text-violet-400">
              <Sparkles className="h-5 w-5" />
            </div>
            <div>
              <div className="text-[15px] font-semibold text-zinc-900 dark:text-white">
                Mở Upload Studio
              </div>
              <div className="text-xs text-zinc-500 dark:text-zinc-400">
                Gắn sẵn Album hoặc Thẻ trước khi tải lên
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              setUploadSheetOpen(false);
              onNavigate('google-photos');
            }}
            className="flex w-full items-center gap-3.5 rounded-2xl border border-zinc-200/80 dark:border-white/[0.08] bg-zinc-50 dark:bg-zinc-950/60 px-4 py-3.5 text-left active:scale-[0.98] transition cursor-pointer"
          >
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-sky-500/15 text-sky-600 dark:text-sky-400">
              <CloudDownload className="h-5 w-5" />
            </div>
            <div>
              <div className="text-[15px] font-semibold text-zinc-900 dark:text-white">
                Đồng bộ từ Google Photos
              </div>
              <div className="text-xs text-zinc-500 dark:text-zinc-400">
                Chuyển ảnh từ Google Photos đang đầy về máy chủ
              </div>
            </div>
          </button>
        </div>
      </Modal>

      {/* Mobile Account & Storage Bottom Sheet */}
      <Modal
        open={accountSheetOpen}
        onClose={() => setAccountSheetOpen(false)}
        title={user.username}
        subtitle={user.role === 'admin' ? 'Quản trị viên thư viện' : 'Thành viên thư viện'}
      >
        <div className="space-y-4">
          <div className="rounded-2xl border border-zinc-200/80 dark:border-white/[0.08] bg-zinc-50 dark:bg-zinc-950/60 p-4">
            <div className="flex items-center justify-between text-xs font-medium text-zinc-600 dark:text-zinc-400">
              <span>Dung lượng đã dùng</span>
              <span className="font-semibold text-blue-600 dark:text-blue-400">{usedPct}%</span>
            </div>
            <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
              <div
                className="h-full rounded-full bg-gradient-to-r from-blue-500 to-indigo-500 transition-all duration-500"
                style={{ width: `${Math.max(usedPct, user.storage_used > 0 ? 3 : 0)}%` }}
              />
            </div>
            <div className="mt-1.5 text-xs text-zinc-500 dark:text-zinc-400">
              {formatBytes(user.storage_used)} / {formatBytes(user.storage_quota)}
            </div>
          </div>

          <SwitchRow
            checked={dark}
            onChange={onToggleTheme}
            icon={dark ? <Moon className="h-4 w-4 text-indigo-400" /> : <Sun className="h-4 w-4 text-amber-500" />}
            title="Giao diện tối"
            description="Dịu mắt và tiết kiệm pin màn hình OLED"
            compact
          />

          <div className="grid grid-cols-1 gap-2">
            {user.role === 'admin' && (
              <Button
                variant="secondary"
                className="w-full justify-start"
                leftIcon={<Settings className="h-4 w-4" />}
                onClick={() => {
                  setAccountSheetOpen(false);
                  onNavigate('settings');
                }}
              >
                Cài đặt quản trị
              </Button>
            )}
            <Button
              variant="danger"
              className="w-full justify-start"
              leftIcon={<LogOut className="h-4 w-4" />}
              onClick={() => {
                setAccountSheetOpen(false);
                onLogout();
              }}
            >
              Đăng xuất
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
