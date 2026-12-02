import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Archive,
  Camera,
  Check,
  FolderHeart,
  FolderPlus,
  Grid2x2,
  Grid3x3,
  Heart,
  ImagePlus,
  Loader2,
  RotateCcw,
  Shield,
  Sparkles,
  Trash2,
  UploadCloud,
  X,
  Zap,
} from 'lucide-react';
import { api, getStoredToken, setStoredToken } from './lib/api';
import { clearAppCache, getCached, setCached, useDelayedLoading } from './lib/cache';
import { isVideoFilename } from './lib/format';
import type {
  AlbumWithCount,
  MediaItem,
  SetupStatus,
  TimeBucket,
  UserPublic,
} from './types/api';
import { AdminSettingsView } from './components/AdminSettingsView';
import { AlbumsView } from './components/AlbumsView';
import { AppShell, type NavSection } from './components/AppShell';
import { AuthScreen } from './components/AuthScreen';
import { ExploreView } from './components/ExploreView';
import { GooglePhotosImportView } from './components/GooglePhotosImportView';
import { JustifiedGrid } from './components/JustifiedGrid';
import { Lightbox } from './components/Lightbox';
import { MobileLibraryView } from './components/MobileLibraryView';
import { PeopleView } from './components/PeopleView';
import { PlacesView } from './components/PlacesView';
import { PublicShareView } from './components/PublicShareView';
import { SearchView } from './components/SearchView';
import { SetupWizard } from './components/SetupWizard';
import { SharesView } from './components/SharesView';
import { TimeScrubber } from './components/TimeScrubber';
import { UploadQueue, type UploadTask } from './components/UploadQueue';
import { UploadStudioModal } from './components/UploadStudioModal';
import { Button, Modal, PageHeader, useConfirm, useToast } from './components/ui';

function getPublicShareTokenFromPath(): string | null {
  const match = window.location.pathname.match(/^\/s\/([^/]+)\/?$/);
  return match ? decodeURIComponent(match[1]) : null;
}

export function App() {
  const publicToken = getPublicShareTokenFromPath();
  if (publicToken) {
    return <PublicShareView token={publicToken} />;
  }

  return <AuthenticatedApp />;
}

function AuthenticatedApp() {
  const confirm = useConfirm();
  const toast = useToast();

  const [dark, setDark] = useState<boolean>(() => {
    const saved = localStorage.getItem('mephotos_theme');
    return saved ? saved === 'dark' : true;
  });

  const [gridDensity, setGridDensity] = useState<'compact' | 'comfortable' | 'spacious'>(() => {
    const saved = localStorage.getItem('mephotos_grid_density');
    if (saved === 'compact' || saved === 'comfortable' || saved === 'spacious') return saved;
    return typeof window !== 'undefined' && window.innerWidth < 640 ? 'compact' : 'comfortable';
  });

  function selectGridDensity(next: 'compact' | 'comfortable' | 'spacious') {
    setGridDensity(next);
    localStorage.setItem('mephotos_grid_density', next);
  }

  const [setupStatus, setSetupStatus] = useState<SetupStatus | null>(null);
  const [user, setUser] = useState<UserPublic | null>(null);
  const [booting, setBooting] = useState(true);
  const [section, setSection] = useState<NavSection>('photos');
  const [jumpPersonId, setJumpPersonId] = useState<string | null>(null);

  const [items, setItems] = useState<MediaItem[]>([]);
  const [timelineHydrated, setTimelineHydrated] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingTimeline, setLoadingTimeline] = useState(false);
  const showBootSpinner = useDelayedLoading(booting, 180);
  const [buckets, setBuckets] = useState<TimeBucket[]>([]);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const lastSelectedRef = useRef<string | null>(null);
  const [albumPickerOpen, setAlbumPickerOpen] = useState(false);
  const [albumsList, setAlbumsList] = useState<AlbumWithCount[]>([]);

  // Pro Upload Studio & Floating Queue state
  const [uploadStudioOpen, setUploadStudioOpen] = useState(false);
  const [uploadTasks, setUploadTasks] = useState<UploadTask[]>([]);
  const uploadTasksRef = useRef<UploadTask[]>([]);
  uploadTasksRef.current = uploadTasks;
  const scrollContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    localStorage.setItem('mephotos_theme', dark ? 'dark' : 'light');
    const themeMeta = document.querySelector('meta[name="theme-color"]');
    if (themeMeta) themeMeta.setAttribute('content', dark ? '#09090b' : '#fafafa');
  }, [dark]);

  // Global Ctrl+K / Cmd+K shortcut for Spotlight AI Search
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setLightboxIndex(null);
        setSection('search');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const status = await api.getSetupStatus();
        setSetupStatus(status);
        document.title = status.site_name;

        if (!status.initialized) {
          if (window.location.pathname !== '/setup') {
            window.history.replaceState({}, '', '/setup');
          }
          setBooting(false);
          return;
        }

        if (window.location.pathname === '/setup') {
          window.history.replaceState({}, '', '/');
        }

        if (getStoredToken()) {
          try {
            const me = await api.me();
            setUser(me);
          } catch {
            setStoredToken('');
          }
        }
      } finally {
        setBooting(false);
      }
    })();
  }, []);

  const isTimelineSection =
    section === 'photos' ||
    section === 'favorites' ||
    section === 'archive' ||
    section === 'trash';

  const loadTimeline = useCallback(
    async (reset = false) => {
      if (!user || !isTimelineSection) return;
      const cacheKey = `timeline:${section}`;
      if (reset) {
        const cached = getCached<{ items: MediaItem[]; nextCursor: string | null }>(cacheKey);
        if (cached) {
          setItems(cached.items);
          setNextCursor(cached.nextCursor);
          setTimelineHydrated(true);
        } else {
          setTimelineHydrated(false);
        }
      }
      setLoadingTimeline(true);
      try {
        const res = await api.getTimeline({
          cursor: reset ? null : nextCursor,
          limit: 60,
          favorite: section === 'favorites' ? true : undefined,
          archived: section === 'archive',
          trashed: section === 'trash',
        });
        setItems((prev) => {
          const next = reset ? res.items : [...prev, ...res.items];
          if (reset) {
            setCached(cacheKey, { items: next, nextCursor: res.next_cursor ?? null });
          }
          return next;
        });
        setNextCursor(res.next_cursor ?? null);
        setTimelineHydrated(true);
        if (reset && section === 'photos') {
          api
            .getBuckets()
            .then((b) => setBuckets(b.buckets))
            .catch(() => {});
        }
      } finally {
        setLoadingTimeline(false);
      }
    },
    [user, section, isTimelineSection, nextCursor],
  );

  useEffect(() => {
    if (!user || !isTimelineSection) return;
    setSelectedIds(new Set());
    setLightboxIndex(null);
    loadTimeline(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, section]);

  useEffect(() => {
    if (!user || !isTimelineSection) return;
    const hasPending = items.some((i) => i.status === 'pending' || i.status === 'processing');
    if (!hasPending) return;
    const timer = setTimeout(() => {
      loadTimeline(true);
      api
        .me()
        .then(setUser)
        .catch(() => {});
    }, 1800);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, user, isTimelineSection]);

  const createTasksFromFiles = useCallback((fileList: FileList | File[]): UploadTask[] => {
    const files = Array.from(fileList).filter(
      (f) =>
        f.type.startsWith('image/') ||
        f.type.startsWith('video/') ||
        isVideoFilename(f.name) ||
        !f.type,
    );
    return files.map((file) => {
      const isVideo = file.type.startsWith('video/') || isVideoFilename(file.name);
      return {
        id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
        file,
        filename: file.name || (isVideo ? `video-${Date.now()}.mp4` : `image-${Date.now()}.png`),
        sizeBytes: file.size,
        isVideo,
        previewUrl:
          file.type.startsWith('image/') || isVideo ? URL.createObjectURL(file) : '',
        progress: 0,
        loadedBytes: 0,
        speedBps: 0,
        status: 'queued',
      };
    });
  }, []);

  const executeUploadBatch = useCallback(
    async (batch: UploadTask[], options?: { albumId?: string; tagName?: string }) => {
      if (batch.length === 0) return;

      const uploadedMediaIds: string[] = [];

      for (const task of batch) {
        setUploadTasks((prev) =>
          prev.map((t) => (t.id === task.id ? { ...t, status: 'uploading', progress: 2 } : t)),
        );

        try {
          const res = await api.uploadFileWithProgress(task.file, (pct, loadedBytes, speedBps) => {
            setUploadTasks((prev) =>
              prev.map((t) =>
                t.id === task.id ? { ...t, progress: pct, loadedBytes, speedBps } : t,
              ),
            );
          });

          uploadedMediaIds.push(res.media_id);

          setUploadTasks((prev) =>
            prev.map((t) =>
              t.id === task.id
                ? {
                    ...t,
                    progress: 100,
                    loadedBytes: t.sizeBytes,
                    status: 'processing',
                    mediaId: res.media_id,
                  }
                : t,
            ),
          );

          if (options?.tagName) {
            await api.addTagToMedia(res.media_id, options.tagName).catch(() => {});
          }

          // Smoothly mark done shortly after worker accepts job
          setTimeout(() => {
            setUploadTasks((prev) =>
              prev.map((t) => (t.id === task.id ? { ...t, status: 'done' } : t)),
            );
          }, 900);
        } catch (err) {
          setUploadTasks((prev) =>
            prev.map((t) =>
              t.id === task.id
                ? {
                    ...t,
                    status: 'error',
                    error: err instanceof Error ? err.message : 'Upload failed',
                  }
                : t,
            ),
          );
        }
      }

      if (options?.albumId && uploadedMediaIds.length > 0) {
        await api.addItemsToAlbum(options.albumId, uploadedMediaIds).catch(() => {});
      }

      if (uploadedMediaIds.length > 0) {
        toast.success(`Đã tải lên ${uploadedMediaIds.length} tệp`);
      }

      if (section !== 'photos') {
        setSection('photos');
      } else {
        loadTimeline(true);
      }
      api
        .me()
        .then(setUser)
        .catch(() => {});
    },
    [section, loadTimeline, toast],
  );

  // Stage files inside Upload Studio
  const handleStageFiles = useCallback(
    (fileList: FileList | File[]) => {
      const created = createTasksFromFiles(fileList);
      if (created.length === 0) return;
      setUploadTasks((prev) => [...created, ...prev]);
    },
    [createTasksFromFiles],
  );

  // Global Drop or Ctrl+V Paste -> immediately upload with sleek Floating Dock!
  const handleInstantDropOrPaste = useCallback(
    (fileList: FileList | File[]) => {
      const created = createTasksFromFiles(fileList);
      if (created.length === 0) return;
      setUploadTasks((prev) => [...created, ...prev]);
      if (!uploadStudioOpen) {
        executeUploadBatch(created);
      }
    },
    [createTasksFromFiles, uploadStudioOpen, executeUploadBatch],
  );

  const handleStartQueuedUploads = useCallback(
    (options: { albumId?: string; tagName?: string }) => {
      const queued = uploadTasksRef.current.filter((t) => t.status === 'queued');
      executeUploadBatch(queued, options);
    },
    [executeUploadBatch],
  );

  const handleRemoveTask = useCallback((id: string) => {
    setUploadTasks((prev) => {
      const target = prev.find((t) => t.id === id);
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((t) => t.id !== id);
    });
  }, []);

  const handleClearFinished = useCallback(() => {
    setUploadTasks((prev) => {
      prev.forEach((t) => {
        if (t.status !== 'uploading' && t.status !== 'processing' && t.previewUrl) {
          URL.revokeObjectURL(t.previewUrl);
        }
      });
      return prev.filter((t) => t.status === 'uploading' || t.status === 'processing');
    });
  }, []);

  function handleToggleSelect(id: string, shiftKey: boolean) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (shiftKey && lastSelectedRef.current) {
        const startIdx = items.findIndex((m) => m.id === lastSelectedRef.current);
        const endIdx = items.findIndex((m) => m.id === id);
        if (startIdx !== -1 && endIdx !== -1) {
          const [from, to] = startIdx < endIdx ? [startIdx, endIdx] : [endIdx, startIdx];
          for (let i = from; i <= to; i++) next.add(items[i].id);
          return next;
        }
      }
      if (next.has(id)) next.delete(id);
      else next.add(id);
      lastSelectedRef.current = id;
      return next;
    });
  }

  async function handleToggleFavorite(item: MediaItem) {
    const updated = await api.updateMedia(item.id, { is_favorite: !item.is_favorite });
    setItems((prev) =>
      section === 'favorites' && !updated.is_favorite
        ? prev.filter((m) => m.id !== updated.id)
        : prev.map((m) => (m.id === updated.id ? updated : m)),
    );
  }

  async function handleBulkFavorite() {
    const ids = Array.from(selectedIds);
    await Promise.all(ids.map((id) => api.updateMedia(id, { is_favorite: true })));
    setSelectedIds(new Set());
    toast.success(`Đã gắn yêu thích ${ids.length} ảnh`);
    loadTimeline(true);
  }

  async function handleBulkArchive() {
    const ids = Array.from(selectedIds);
    const targetArchived = section !== 'archive';
    await Promise.all(ids.map((id) => api.updateMedia(id, { is_archived: targetArchived })));
    setSelectedIds(new Set());
    toast.info(
      targetArchived
        ? `Đã chuyển ${ids.length} ảnh vào Lưu trữ`
        : `Đã đưa ${ids.length} ảnh lại vào Dòng thời gian`,
    );
    loadTimeline(true);
  }

  async function handleBulkDelete() {
    const ids = Array.from(selectedIds);
    const permanent = section === 'trash';
    if (permanent) {
      const ok = await confirm({
        title: `Xóa vĩnh viễn ${ids.length} ảnh?`,
        description:
          'Ảnh sẽ bị xóa khỏi cơ sở dữ liệu và giải phóng ổ cứng. Hành động này không thể hoàn tác.',
        confirmLabel: 'Xóa vĩnh viễn',
        variant: 'danger',
      });
      if (!ok) return;
    }
    await Promise.all(ids.map((id) => api.deleteMedia(id, permanent)));
    setSelectedIds(new Set());
    toast.info(
      permanent
        ? `Đã xóa vĩnh viễn ${ids.length} ảnh`
        : `Đã chuyển ${ids.length} ảnh vào Thùng rác`,
    );
    loadTimeline(true);
    api
      .me()
      .then(setUser)
      .catch(() => {});
  }

  async function handleBulkRestore() {
    const ids = Array.from(selectedIds);
    await Promise.all(ids.map((id) => api.restoreMedia(id)));
    setSelectedIds(new Set());
    toast.success(`Đã khôi phục ${ids.length} ảnh`);
    loadTimeline(true);
  }

  async function openBulkAlbumPicker() {
    setAlbumsList(await api.listAlbums());
    setAlbumPickerOpen(true);
  }

  async function handleAddSelectedToAlbum(albumId: string) {
    const count = selectedIds.size;
    await api.addItemsToAlbum(albumId, Array.from(selectedIds));
    const album = albumsList.find((a) => a.id === albumId);
    setAlbumPickerOpen(false);
    setSelectedIds(new Set());
    toast.success(`Đã thêm ${count} ảnh vào "${album?.title || 'Album'}"`);
  }

  function jumpToMonth(yearMonth: string) {
    const container = scrollContainerRef.current;
    if (!container) return;
    const target = container.querySelector(`[data-month="${yearMonth}"]`);
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  if (booting) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-zinc-50 dark:bg-zinc-950 text-zinc-400">
        {showBootSpinner && <Loader2 className="h-6 w-6 animate-spin text-blue-500" />}
      </div>
    );
  }

  if (setupStatus && !setupStatus.initialized) {
    return (
      <SetupWizard
        initialStatus={setupStatus}
        onComplete={(adminUser) => {
          setUser(adminUser);
          api.getSetupStatus().then((fresh) => {
            setSetupStatus(fresh);
            document.title = fresh.site_name;
          });
        }}
      />
    );
  }

  if (!user || !setupStatus) {
    return (
      <AuthScreen
        setupStatus={
          setupStatus || {
            initialized: true,
            site_name: 'mephotos',
            allow_registration: false,
            default_quota_gb: 100,
            default_strip_gps: true,
            db_ok: true,
            storage: { writable: true, backend: 'local_cas', path: '/data/storage' },
            version: '0.1.0',
          }
        }
        onSuccess={(u) => setUser(u)}
      />
    );
  }

  const activeUploadCount = uploadTasks.filter(
    (t) => t.status === 'uploading' || t.status === 'processing',
  ).length;

  const sectionHeader: Record<string, { title: string; subtitle: string }> = {
    photos: {
      title: 'Ảnh của bạn',
      subtitle: 'Kéo thả ảnh vào màn hình, dán Ctrl+V hoặc mở Upload Studio',
    },
    favorites: { title: 'Yêu thích', subtitle: 'Những khoảnh khắc đẹp nhất bạn đã gắn sao' },
    archive: { title: 'Lưu trữ', subtitle: 'Ảnh ẩn khỏi dòng thời gian chính' },
    trash: { title: 'Thùng rác', subtitle: 'Ảnh đã xóa mềm — có thể khôi phục hoặc xóa vĩnh viễn' },
  };

  return (
    <>
      <AppShell
        siteName={setupStatus.site_name}
        user={user}
        active={section}
        onNavigate={setSection}
        onTriggerUpload={() => setUploadStudioOpen(true)}
        onQuickUploadFiles={handleInstantDropOrPaste}
        activeUploadCount={activeUploadCount}
        hideMobileBottomBar={selectedIds.size > 0 && isTimelineSection}
        dark={dark}
        onToggleTheme={() => setDark((d) => !d)}
        onLogout={() => {
          clearAppCache();
          setStoredToken('');
          setUser(null);
        }}
      >
        {/* Desktop Multi-select floating glass action bar */}
        {selectedIds.size > 0 && isTimelineSection && (
          <div className="animate-popover-in hidden md:flex absolute top-3 left-1/2 -translate-x-1/2 z-30 items-center gap-1.5 rounded-2xl border border-zinc-200/90 dark:border-white/15 bg-white/92 dark:bg-zinc-900/92 text-zinc-900 dark:text-white glass-panel px-3 py-2 shadow-2xl select-none">
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7"
              onClick={() => setSelectedIds(new Set())}
              aria-label="Bỏ chọn"
            >
              <X className="h-4 w-4" />
            </Button>
            <span className="text-xs font-semibold pr-2 border-r border-zinc-200 dark:border-white/15 whitespace-nowrap">
              {selectedIds.size} mục
            </span>

            {section === 'trash' ? (
              <Button
                variant="subtle"
                size="xs"
                className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/25"
                leftIcon={<RotateCcw className="h-3.5 w-3.5" />}
                onClick={handleBulkRestore}
              >
                Khôi phục
              </Button>
            ) : (
              <>
                <Button
                  variant="ghost"
                  size="xs"
                  leftIcon={<FolderPlus className="h-3.5 w-3.5" />}
                  onClick={openBulkAlbumPicker}
                >
                  Album
                </Button>
                <Button
                  variant="ghost"
                  size="xs"
                  leftIcon={<Heart className="h-3.5 w-3.5" />}
                  onClick={handleBulkFavorite}
                >
                  Thích
                </Button>
                <Button
                  variant="ghost"
                  size="xs"
                  leftIcon={<Archive className="h-3.5 w-3.5" />}
                  onClick={handleBulkArchive}
                >
                  {section === 'archive' ? 'Bỏ lưu trữ' : 'Lưu trữ'}
                </Button>
              </>
            )}

            <Button
              variant="danger"
              size="xs"
              leftIcon={<Trash2 className="h-3.5 w-3.5" />}
              onClick={handleBulkDelete}
            >
              {section === 'trash' ? 'Xóa vĩnh viễn' : 'Xóa'}
            </Button>
          </div>
        )}

        {/* Mobile Bottom-Docked Multi-select Action Bar (replaces bottom tabs while selecting) */}
        {selectedIds.size > 0 && isTimelineSection && (
          <div className="animate-sheet-up flex md:hidden fixed inset-x-0 bottom-0 z-40 flex-col border-t border-zinc-200/90 dark:border-white/12 bg-white/96 dark:bg-zinc-950/96 text-zinc-900 dark:text-white glass-panel px-3 pt-2.5 pb-[max(0.65rem,env(safe-area-inset-bottom))] shadow-[0_-12px_36px_rgba(0,0,0,0.2)] select-none">
            <div className="flex items-center justify-between px-1 pb-2 border-b border-zinc-200/70 dark:border-white/[0.07]">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedIds(new Set())}
                  className="flex h-7 w-7 items-center justify-center rounded-full bg-zinc-200/80 dark:bg-white/10 active:scale-95 transition"
                  aria-label="Bỏ chọn"
                >
                  <X className="h-4 w-4" />
                </button>
                <span className="text-sm font-semibold">Đã chọn {selectedIds.size} mục</span>
              </div>
              <button
                type="button"
                onClick={() =>
                  setSelectedIds(
                    selectedIds.size === items.length
                      ? new Set()
                      : new Set(items.map((i) => i.id)),
                  )
                }
                className="text-xs font-semibold text-blue-600 dark:text-blue-400 active:opacity-70"
              >
                {selectedIds.size === items.length ? 'Bỏ chọn tất cả' : 'Chọn tất cả'}
              </button>
            </div>

            <div className="mt-2 grid grid-cols-4 gap-1">
              {section === 'trash' ? (
                <>
                  <button
                    type="button"
                    onClick={handleBulkRestore}
                    className="col-span-2 flex flex-col items-center justify-center gap-1 rounded-2xl bg-emerald-500/12 py-2 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 active:scale-95 transition"
                  >
                    <RotateCcw className="h-4.5 w-4.5" />
                    <span>Khôi phục</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleBulkDelete}
                    className="col-span-2 flex flex-col items-center justify-center gap-1 rounded-2xl bg-red-500/12 py-2 text-[11px] font-semibold text-red-600 dark:text-red-400 active:scale-95 transition"
                  >
                    <Trash2 className="h-4.5 w-4.5" />
                    <span>Xóa vĩnh viễn</span>
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={openBulkAlbumPicker}
                    className="flex flex-col items-center justify-center gap-1 rounded-2xl py-2 text-[11px] font-medium text-zinc-700 dark:text-zinc-200 active:bg-zinc-200/70 dark:active:bg-white/10 transition"
                  >
                    <FolderPlus className="h-4.5 w-4.5 text-blue-500" />
                    <span>Album</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleBulkFavorite}
                    className="flex flex-col items-center justify-center gap-1 rounded-2xl py-2 text-[11px] font-medium text-zinc-700 dark:text-zinc-200 active:bg-zinc-200/70 dark:active:bg-white/10 transition"
                  >
                    <Heart className="h-4.5 w-4.5 text-rose-500" />
                    <span>Yêu thích</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleBulkArchive}
                    className="flex flex-col items-center justify-center gap-1 rounded-2xl py-2 text-[11px] font-medium text-zinc-700 dark:text-zinc-200 active:bg-zinc-200/70 dark:active:bg-white/10 transition"
                  >
                    <Archive className="h-4.5 w-4.5 text-zinc-500 dark:text-zinc-300" />
                    <span>{section === 'archive' ? 'Bỏ lưu' : 'Lưu trữ'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleBulkDelete}
                    className="flex flex-col items-center justify-center gap-1 rounded-2xl py-2 text-[11px] font-semibold text-red-600 dark:text-red-400 active:bg-red-500/15 transition"
                  >
                    <Trash2 className="h-4.5 w-4.5" />
                    <span>Xóa</span>
                  </button>
                </>
              )}
            </div>
          </div>
        )}

        {/* Active Timeline View */}
        {isTimelineSection && (
          <div
            key={section}
            ref={scrollContainerRef}
            className="animate-page-in h-full overflow-y-auto px-3 sm:px-6 lg:px-8 py-4 sm:py-6 sm:pr-12"
          >
            <PageHeader
              title={sectionHeader[section].title}
              subtitle={sectionHeader[section].subtitle}
              actions={
                items.length > 0 ? (
                  <>
                    {/* Mobile quick 2-state density toggle */}
                    <button
                      type="button"
                      onClick={() =>
                        selectGridDensity(gridDensity === 'compact' ? 'comfortable' : 'compact')
                      }
                      title={
                        gridDensity === 'compact' ? 'Chuyển lưới ảnh lớn' : 'Chuyển lưới ảnh gọn'
                      }
                      className="flex sm:hidden h-8 w-8 items-center justify-center rounded-xl border border-zinc-200 dark:border-white/10 bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300 active:scale-95 transition"
                      aria-label="Đổi mật độ lưới"
                    >
                      {gridDensity === 'compact' ? (
                        <Grid2x2 className="h-4 w-4" />
                      ) : (
                        <Grid3x3 className="h-4 w-4" />
                      )}
                    </button>

                    {/* Desktop 3-level density switcher */}
                    <div className="hidden sm:inline-flex items-center rounded-xl border border-zinc-200/90 dark:border-white/[0.08] bg-white/80 dark:bg-zinc-900/70 p-0.5">
                      {(
                        [
                          { id: 'compact', label: 'Gọn' },
                          { id: 'comfortable', label: 'Vừa' },
                          { id: 'spacious', label: 'Lớn' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => selectGridDensity(opt.id)}
                          className={`rounded-lg px-2.5 py-1 text-xs font-medium transition cursor-pointer ${
                            gridDensity === opt.id
                              ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-950 shadow-xs'
                              : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>

                    <Button
                      variant="secondary"
                      size="xs"
                      leftIcon={<Check className="h-3.5 w-3.5" />}
                      onClick={() =>
                        setSelectedIds(
                          selectedIds.size === items.length
                            ? new Set()
                            : new Set(items.map((i) => i.id)),
                        )
                      }
                    >
                      {selectedIds.size === items.length ? 'Bỏ chọn' : 'Chọn tất cả'}
                    </Button>
                  </>
                ) : undefined
              }
            />

            {timelineHydrated && items.length === 0 && !loadingTimeline ? (
              section === 'photos' ? (
                /* Pro Atmospheric Hero Empty State */
                <div className="relative mt-8 sm:mt-14 flex flex-col items-center justify-center overflow-hidden rounded-[2rem] border border-zinc-200/80 dark:border-white/[0.08] bg-white/70 dark:bg-zinc-900/45 px-6 py-16 text-center select-none">
                  <div className="animate-aurora pointer-events-none absolute -top-24 h-72 w-[480px] rounded-full bg-gradient-to-tr from-blue-600/20 via-indigo-500/15 to-cyan-400/20 blur-3xl" />

                  <div className="relative mb-6 flex h-28 w-52 items-center justify-center">
                    <div
                      style={{ '--r': '-15deg' } as React.CSSProperties}
                      className="animate-float absolute left-4 flex h-20 w-16 items-center justify-center rounded-2xl border border-white/15 bg-gradient-to-br from-rose-500/35 to-orange-500/25 shadow-xl"
                    >
                      <Heart className="h-5 w-5 text-rose-300/80" />
                    </div>
                    <div
                      style={{ '--r': '15deg', animationDelay: '0.9s' } as React.CSSProperties}
                      className="animate-float absolute right-4 flex h-20 w-16 items-center justify-center rounded-2xl border border-white/15 bg-gradient-to-br from-cyan-400/35 to-blue-600/25 shadow-xl"
                    >
                      <Camera className="h-5 w-5 text-sky-200/80" />
                    </div>
                    <div className="relative z-10 flex h-22 w-22 items-center justify-center rounded-3xl border border-blue-400/40 bg-gradient-to-br from-sky-500 via-blue-600 to-indigo-600 text-white shadow-2xl shadow-blue-600/35">
                      <UploadCloud className="h-9 w-9" />
                    </div>
                  </div>

                  <h2 className="font-display relative text-3xl sm:text-4xl font-semibold">
                    Bắt đầu thư viện ảnh của bạn
                  </h2>
                  <p className="relative mt-3 max-w-lg text-[15px] leading-relaxed text-zinc-500 dark:text-zinc-400">
                    Kéo thả ảnh hoặc cả thư mục từ máy tính, dán nhanh bằng{' '}
                    <kbd className="rounded-md border border-zinc-300 dark:border-white/15 bg-zinc-100 dark:bg-white/10 px-1.5 py-0.5 font-mono text-[11px]">
                      Ctrl+V
                    </kbd>{' '}
                    hoặc mở Upload Studio.
                  </p>

                  <Button
                    size="lg"
                    className="cta-sheen relative mt-6 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 shadow-xl shadow-blue-600/25"
                    leftIcon={<ImagePlus className="h-4 w-4" />}
                    onClick={() => setUploadStudioOpen(true)}
                  >
                    Mở Upload Studio
                  </Button>

                  <div className="relative mt-8 flex flex-wrap items-center justify-center gap-2 text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200 dark:border-white/[0.08] bg-zinc-100/80 dark:bg-white/[0.04] px-3 py-1">
                      <Zap className="h-3 w-3 text-amber-400" /> Tự loại bỏ ảnh trùng
                    </span>
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200 dark:border-white/[0.08] bg-zinc-100/80 dark:bg-white/[0.04] px-3 py-1">
                      <Sparkles className="h-3 w-3 text-violet-400" /> Tìm kiếm &amp; nhận diện thông minh
                    </span>
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200 dark:border-white/[0.08] bg-zinc-100/80 dark:bg-white/[0.04] px-3 py-1">
                      <Shield className="h-3 w-3 text-emerald-400" /> Chia sẻ riêng tư, ẩn vị trí
                    </span>
                  </div>
                </div>
              ) : (
                <div className="mt-20 flex flex-col items-center text-center px-4 select-none">
                  <div className="flex h-20 w-20 items-center justify-center rounded-3xl bg-zinc-200/70 dark:bg-white/[0.04] text-zinc-400">
                    <ImagePlus className="h-9 w-9" />
                  </div>
                  <h3 className="mt-5 text-base font-semibold">Chưa có ảnh nào trong mục này</h3>
                  <p className="mt-1 max-w-sm text-sm text-zinc-500">
                    Các bức ảnh tương ứng sẽ xuất hiện gọn gàng tại đây.
                  </p>
                </div>
              )
            ) : (
              <>
                <JustifiedGrid
                  items={items}
                  density={gridDensity}
                  selectedIds={selectedIds}
                  onToggleSelect={handleToggleSelect}
                  onToggleFavorite={section === 'trash' ? undefined : handleToggleFavorite}
                  onOpenLightbox={(idx) => setLightboxIndex(idx)}
                />

                {nextCursor && (
                  <div className="my-8 flex justify-center">
                    <Button
                      variant="secondary"
                      loading={loadingTimeline}
                      onClick={() => loadTimeline(false)}
                    >
                      Tải thêm ảnh cũ hơn
                    </Button>
                  </div>
                )}
              </>
            )}

            {section === 'photos' && (
              <TimeScrubber buckets={buckets} onSelectMonth={jumpToMonth} />
            )}
          </div>
        )}

        {section === 'library' && <MobileLibraryView user={user} onNavigate={setSection} />}

        {section === 'search' && (
          <SearchView
            publicBaseUrl={setupStatus.public_base_url}
            defaultStripGps={setupStatus.default_strip_gps}
            onNavigateToPerson={(pid) => {
              setJumpPersonId(pid);
              setSection('people');
            }}
          />
        )}

        {section === 'people' && (
          <PeopleView
            initialPersonId={jumpPersonId}
            onClearInitialPerson={() => setJumpPersonId(null)}
            publicBaseUrl={setupStatus.public_base_url}
            defaultStripGps={setupStatus.default_strip_gps}
          />
        )}

        {section === 'places' && (
          <PlacesView
            dark={dark}
            publicBaseUrl={setupStatus.public_base_url}
            defaultStripGps={setupStatus.default_strip_gps}
            onNavigateToPerson={(pid) => {
              setJumpPersonId(pid);
              setSection('people');
            }}
          />
        )}

        {section === 'albums' && (
          <AlbumsView
            publicBaseUrl={setupStatus.public_base_url}
            defaultStripGps={setupStatus.default_strip_gps}
          />
        )}

        {section === 'explore' && (
          <ExploreView
            publicBaseUrl={setupStatus.public_base_url}
            defaultStripGps={setupStatus.default_strip_gps}
          />
        )}

        {section === 'shares' && <SharesView publicBaseUrl={setupStatus.public_base_url} />}

        {section === 'google-photos' && (
          <GooglePhotosImportView
            isAdmin={user.role === 'admin'}
            onImportCompleted={() => {
              clearAppCache();
              api
                .me()
                .then(setUser)
                .catch(() => {});
            }}
          />
        )}

        {section === 'settings' && user.role === 'admin' && (
          <AdminSettingsView
            onUpdated={(s) => {
              document.title = s.site_name;
              setSetupStatus((prev) =>
                prev
                  ? {
                      ...prev,
                      site_name: s.site_name,
                      public_base_url: s.public_base_url,
                      allow_registration: s.allow_registration,
                      default_strip_gps: s.default_strip_gps,
                    }
                  : prev,
              );
            }}
          />
        )}
      </AppShell>

      {/* Bulk Album Picker Modal */}
      <Modal
        open={albumPickerOpen}
        onClose={() => setAlbumPickerOpen(false)}
        title={`Thêm ${selectedIds.size} ảnh vào Album`}
        maxWidthClass="max-w-sm"
      >
        {albumsList.length === 0 ? (
          <p className="text-xs text-zinc-400 py-3">
            Chưa có album nào. Hãy sang mục Albums để tạo album trước.
          </p>
        ) : (
          <div className="space-y-1.5 max-h-64 overflow-y-auto">
            {albumsList.map((a) => (
              <button
                key={a.id}
                type="button"
                onClick={() => handleAddSelectedToAlbum(a.id)}
                className="flex w-full items-center justify-between rounded-xl border border-zinc-200/80 dark:border-white/[0.07] bg-zinc-50 dark:bg-zinc-950/60 px-3.5 py-2.5 text-left text-xs font-medium text-zinc-900 dark:text-white hover:border-blue-500/50 hover:bg-blue-500/10 transition cursor-pointer"
              >
                <span className="flex items-center gap-2 truncate">
                  <FolderHeart className="h-4 w-4 text-blue-500 shrink-0" />
                  <span className="truncate">{a.title}</span>
                </span>
                <span className="text-zinc-500 shrink-0">{a.item_count} mục</span>
              </button>
            ))}
          </div>
        )}
      </Modal>

      {/* Pro Upload Studio Modal */}
      <UploadStudioModal
        open={uploadStudioOpen}
        tasks={uploadTasks}
        onClose={() => setUploadStudioOpen(false)}
        onAddFiles={handleStageFiles}
        onRemoveTask={handleRemoveTask}
        onStartUpload={handleStartQueuedUploads}
        onClearFinished={handleClearFinished}
      />

      {/* Cinema Lightbox */}
      {lightboxIndex !== null && (
        <Lightbox
          items={items}
          index={lightboxIndex}
          onChangeIndex={setLightboxIndex}
          onClose={() => setLightboxIndex(null)}
          isTrash={section === 'trash'}
          publicBaseUrl={setupStatus.public_base_url}
          defaultStripGps={setupStatus.default_strip_gps}
          onNavigateToPerson={(pid) => {
            setLightboxIndex(null);
            setJumpPersonId(pid);
            setSection('people');
          }}
          onItemUpdated={(updated) => {
            setItems((prev) => {
              if (
                (section === 'favorites' && !updated.is_favorite) ||
                (section === 'photos' && updated.is_archived) ||
                (section === 'archive' && !updated.is_archived)
              ) {
                return prev.filter((m) => m.id !== updated.id);
              }
              return prev.map((m) => (m.id === updated.id ? updated : m));
            });
          }}
          onItemDeleted={(id) => {
            setItems((prev) => {
              const next = prev.filter((m) => m.id !== id);
              if (next.length === 0) setLightboxIndex(null);
              else if (lightboxIndex >= next.length) setLightboxIndex(next.length - 1);
              return next;
            });
            api
              .me()
              .then(setUser)
              .catch(() => {});
          }}
        />
      )}

      {/* Full-Screen Aurora Dropzone + Pro Floating Upload Dock */}
      <UploadQueue
        tasks={uploadTasks}
        studioOpen={uploadStudioOpen}
        onDropFiles={handleInstantDropOrPaste}
        onOpenStudio={() => setUploadStudioOpen(true)}
        onClearDone={handleClearFinished}
      />
    </>
  );
}
