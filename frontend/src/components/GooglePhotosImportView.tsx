import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  CloudDownload,
  Copy,
  ExternalLink,
  FileArchive,
  FolderHeart,
  FolderOpen,
  HardDrive,
  Heart,
  HelpCircle,
  KeyRound,
  Link2,
  Loader2,
  RefreshCw,
  Sparkles,
  Trash2,
  Unlink,
  UploadCloud,
} from 'lucide-react';
import { api, apiUrl } from '../lib/api';
import { getCached, setCached } from '../lib/cache';
import { formatBytes, formatDateTime } from '../lib/format';
import type {
  GoogleImportStatus,
  GooglePickerSession,
  ImportSession,
  ServerFolderScanResponse,
} from '../types/api';
import {
  Button,
  Modal,
  SegmentedControl,
  SwitchRow,
  TextField,
  useConfirm,
  useToast,
} from './ui';

interface Props {
  isAdmin: boolean;
  onImportCompleted?: () => void;
}

type ImportTab = 'takeout' | 'google';

const SESSIONS_CACHE_KEY = 'import:sessions';
const SCAN_CACHE_KEY = 'import:scan';
const GOOGLE_CACHE_KEY = 'import:google_status';

export function GooglePhotosImportView({ isAdmin, onImportCompleted }: Props) {
  const toast = useToast();
  const confirm = useConfirm();

  const [tab, setTab] = useState<ImportTab>('takeout');

  const [sessions, setSessions] = useState<ImportSession[]>(
    () => getCached<ImportSession[]>(SESSIONS_CACHE_KEY) ?? [],
  );
  const [scan, setScan] = useState<ServerFolderScanResponse | null>(
    () => getCached<ServerFolderScanResponse>(SCAN_CACHE_KEY) ?? null,
  );
  const [googleStatus, setGoogleStatus] = useState<GoogleImportStatus | null>(
    () => getCached<GoogleImportStatus>(GOOGLE_CACHE_KEY) ?? null,
  );

  const [scanningFolder, setScanningFolder] = useState(false);
  const [startingTarget, setStartingTarget] = useState<string | null>(null);

  // Takeout options
  const [createAlbums, setCreateAlbums] = useState(true);
  const [preserveFavorites, setPreserveFavorites] = useState(true);

  // Browser .zip upload state
  const [zipDragging, setZipDragging] = useState(false);
  const [uploadingZip, setUploadingZip] = useState<{
    name: string;
    pct: number;
    loaded: number;
    total: number;
  } | null>(null);
  const zipInputRef = useRef<HTMLInputElement>(null);

  // Google OAuth form
  const [showOAuthForm, setShowOAuthForm] = useState(false);
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [savingOAuth, setSavingOAuth] = useState(false);
  const [connectingGoogle, setConnectingGoogle] = useState(false);
  const [guideModalOpen, setGuideModalOpen] = useState(false);

  // Active Google Picker session
  const [activePicker, setActivePicker] = useState<GooglePickerSession | null>(null);
  const [creatingPicker, setCreatingPicker] = useState(false);
  const [syncingPicker, setSyncingPicker] = useState(false);

  const prevRunningIdsRef = useRef<Set<string>>(new Set());

  const loadSessions = useCallback(async () => {
    try {
      const data = await api.listImportSessions();
      setCached(SESSIONS_CACHE_KEY, data);
      setSessions(data);

      // Detect newly finished sessions to refresh storage & timeline cache
      const prevRunning = prevRunningIdsRef.current;
      const nowRunning = new Set<string>();
      let anyJustCompleted = false;
      for (const s of data) {
        if (s.status === 'queued' || s.status === 'running') {
          nowRunning.add(s.id);
        } else if (s.status === 'completed' && prevRunning.has(s.id)) {
          anyJustCompleted = true;
          toast.success(
            `Đã nhập xong "${s.label}": ${s.imported_count} mục mới` +
              (s.skipped_duplicate_count > 0
                ? `, bỏ qua ${s.skipped_duplicate_count} trùng`
                : ''),
          );
        }
      }
      prevRunningIdsRef.current = nowRunning;
      if (anyJustCompleted) {
        onImportCompleted?.();
      }
    } catch {
      // silent background refresh
    }
  }, [onImportCompleted, toast]);

  const loadFolderScan = useCallback(async (showSpinner = false) => {
    if (showSpinner) setScanningFolder(true);
    try {
      const data = await api.scanImportServerFolder();
      setCached(SCAN_CACHE_KEY, data);
      setScan(data);
    } catch {
      // ignore
    } finally {
      if (showSpinner) setScanningFolder(false);
    }
  }, []);

  const loadGoogleStatus = useCallback(async () => {
    try {
      const data = await api.getGoogleImportStatus();
      setCached(GOOGLE_CACHE_KEY, data);
      setGoogleStatus(data);
      setClientId((prev) => prev || data.client_id);
      if (!data.oauth_configured) {
        setShowOAuthForm(true);
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    loadSessions();
    loadFolderScan(false);
    loadGoogleStatus();
  }, [loadSessions, loadFolderScan, loadGoogleStatus]);

  // Poll sessions every 2s while any session is active
  const hasActiveSession = sessions.some((s) => s.status === 'queued' || s.status === 'running');
  useEffect(() => {
    if (!hasActiveSession) return;
    const timer = window.setInterval(loadSessions, 2000);
    return () => window.clearInterval(timer);
  }, [hasActiveSession, loadSessions]);

  // Listen for Google OAuth popup completion
  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      if (ev.data && ev.data.type === 'mephotos-google-oauth-done') {
        setConnectingGoogle(false);
        if (ev.data.ok) {
          toast.success('Đã kết nối tài khoản Google Photos thành công');
          loadGoogleStatus();
        } else {
          toast.error(ev.data.message || 'Kết nối tài khoản Google chưa thành công');
        }
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [loadGoogleStatus, toast]);

  // Auto-poll Google Picker session while user is picking photos in the Google tab
  useEffect(() => {
    if (!activePicker) return;
    let cancelled = false;

    const checkStatus = async () => {
      try {
        const res = await api.getGooglePickerSessionStatus(activePicker.session_id);
        if (cancelled) return;
        if (res.media_items_set) {
          setSyncingPicker(true);
          try {
            const created = await api.startGooglePickerSync(activePicker.session_id);
            if (!cancelled) {
              setActivePicker(null);
              toast.success('Đã nhận danh sách từ Google Photos — đang tải ảnh về máy chủ!');
              setSessions((prev) => [created, ...prev]);
              prevRunningIdsRef.current.add(created.id);
            }
          } catch (err) {
            if (!cancelled) {
              toast.error(err instanceof Error ? err.message : 'Không bắt đầu tải ảnh được');
            }
          } finally {
            if (!cancelled) setSyncingPicker(false);
          }
        }
      } catch {
        // ignore transient poll errors
      }
    };

    const timer = window.setInterval(checkStatus, 2500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [activePicker, toast]);

  async function handleStartServerImport(target: string | null) {
    const key = target ?? '__all__';
    setStartingTarget(key);
    try {
      const created = await api.startImportServerFolder({
        target,
        create_albums: createAlbums,
        preserve_favorites: preserveFavorites,
      });
      setSessions((prev) => [created, ...prev]);
      prevRunningIdsRef.current.add(created.id);
      toast.success(`Đã bắt đầu nhập "${created.label}"`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể bắt đầu nhập');
    } finally {
      setStartingTarget(null);
    }
  }

  async function handleZipFileSelected(file: File | undefined) {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.zip')) {
      toast.error('Vui lòng chọn tệp nén .zip xuất từ Google Takeout');
      return;
    }
    setUploadingZip({ name: file.name, pct: 0, loaded: 0, total: file.size });
    try {
      const created = await api.uploadTakeoutZipWithProgress(
        file,
        { create_albums: createAlbums, preserve_favorites: preserveFavorites },
        (pct, loaded) => {
          setUploadingZip({ name: file.name, pct, loaded, total: file.size });
        },
      );
      setSessions((prev) => [created, ...prev]);
      prevRunningIdsRef.current.add(created.id);
      toast.success(`Đã tải xong "${file.name}" — máy chủ đang giải nén và nhập ảnh!`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Tải tệp .zip thất bại');
    } finally {
      setUploadingZip(null);
      if (zipInputRef.current) zipInputRef.current.value = '';
    }
  }

  async function handleSaveOAuthConfig(e: React.FormEvent) {
    e.preventDefault();
    if (!clientId.trim()) {
      toast.error('Vui lòng nhập Google Client ID');
      return;
    }
    setSavingOAuth(true);
    try {
      const updated = await api.saveGoogleImportConfig({
        client_id: clientId.trim(),
        client_secret: clientSecret.trim() || undefined,
      });
      setGoogleStatus(updated);
      setCached(GOOGLE_CACHE_KEY, updated);
      setClientSecret('');
      if (updated.oauth_configured) {
        setShowOAuthForm(false);
      }
      toast.success('Đã lưu cấu hình kết nối Google');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không lưu được cấu hình');
    } finally {
      setSavingOAuth(false);
    }
  }

  async function handleConnectGoogle() {
    setConnectingGoogle(true);
    try {
      const { auth_url } = await api.createGoogleAuthUrl();
      const popup = window.open(
        auth_url,
        'mephotos-google-oauth',
        'width=520,height=660,noopener=no',
      );
      if (!popup) {
        window.location.href = auth_url;
      }
    } catch (err) {
      setConnectingGoogle(false);
      toast.error(err instanceof Error ? err.message : 'Không tạo được liên kết đăng nhập Google');
    }
  }

  async function handleDisconnectGoogle() {
    const ok = await confirm({
      title: 'Ngắt kết nối Google Photos?',
      description:
        'Các ảnh đã nhập về máy chủ vẫn được giữ nguyên. Bạn có thể kết nối lại bất cứ lúc nào.',
      confirmLabel: 'Ngắt kết nối',
      variant: 'danger',
    });
    if (!ok) return;
    try {
      await api.disconnectGoogle();
      setActivePicker(null);
      await loadGoogleStatus();
      toast.success('Đã ngắt kết nối tài khoản Google');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Lỗi ngắt kết nối');
    }
  }

  async function handleOpenGooglePicker() {
    setCreatingPicker(true);
    try {
      const session = await api.createGooglePickerSession();
      setActivePicker(session);
      window.open(session.picker_uri, '_blank', 'noopener,noreferrer');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không mở được trình chọn ảnh Google');
    } finally {
      setCreatingPicker(false);
    }
  }

  async function handleManualSyncPicker() {
    if (!activePicker) return;
    setSyncingPicker(true);
    try {
      const created = await api.startGooglePickerSync(activePicker.session_id);
      setActivePicker(null);
      setSessions((prev) => [created, ...prev]);
      prevRunningIdsRef.current.add(created.id);
      toast.success('Đang tải ảnh và video đã chọn từ Google Photos về máy chủ!');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Bạn chưa bấm Xong trên trang chọn ảnh Google');
    } finally {
      setSyncingPicker(false);
    }
  }

  async function handleDeleteSession(id: string) {
    try {
      await api.deleteImportSession(id);
      setSessions((prev) => {
        const next = prev.filter((s) => s.id !== id);
        setCached(SESSIONS_CACHE_KEY, next);
        return next;
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không xóa được lịch sử này');
    }
  }

  function copyText(text: string, label: string) {
    navigator.clipboard
      .writeText(text)
      .then(() => toast.success(`Đã sao chép ${label}`))
      .catch(() => toast.error('Không sao chép được'));
  }

  const hasServerContent =
    scan && scan.exists && (scan.entries.length > 0 || scan.loose_media_count > 0);

  return (
    <div className="animate-page-in h-full overflow-y-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-6">
      <div className="w-full space-y-6 pb-10">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-1.5 rounded-full bg-blue-500/10 px-3 py-1 text-xs font-semibold text-blue-600 dark:text-blue-400">
              <CloudDownload className="h-3.5 w-3.5" />
              Giải phóng bộ nhớ Google Photos
            </div>
            <h1 className="font-display mt-2 text-2xl sm:text-3xl font-semibold">
              Đồng bộ Google Photos
            </h1>
            <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
              Chuyển toàn bộ ảnh &amp; video chất lượng gốc về thư viện riêng, tự lọc trùng và giữ nguyên ngày chụp, vị trí, album.
            </p>
          </div>

          <div className="w-full sm:w-[380px]">
            <SegmentedControl
              value={tab}
              onChange={setTab}
              options={[
                {
                  value: 'takeout',
                  label: 'Google Takeout',
                  icon: <FileArchive className="h-3.5 w-3.5" />,
                },
                {
                  value: 'google',
                  label: 'Kết nối trực tiếp',
                  icon: <Link2 className="h-3.5 w-3.5" />,
                },
              ]}
            />
          </div>
        </div>

        {/* TAB 1: GOOGLE TAKEOUT */}
        {tab === 'takeout' && (
          <div className="space-y-5">
            {/* 3-step Takeout Guide Banner */}
            <div className="rounded-3xl border border-blue-200/80 dark:border-blue-500/20 bg-gradient-to-br from-blue-50/90 via-white to-indigo-50/60 dark:from-blue-950/35 dark:via-zinc-900/70 dark:to-indigo-950/30 p-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2 text-sm font-semibold text-blue-700 dark:text-blue-300">
                    <Sparkles className="h-4 w-4" />
                    Khuyên dùng khi chuyển toàn bộ kho Google Photos đang đầy
                  </div>
                  <p className="text-xs sm:text-sm leading-relaxed text-zinc-600 dark:text-zinc-300">
                    Google Takeout xuất <strong>100% file gốc</strong> kèm đầy đủ{' '}
                    <strong>ngày chụp, tọa độ bản đồ, mô tả, ảnh Yêu thích và Album</strong>.
                    Mở Takeout → bấm <em>Bỏ chọn tất cả</em> → chỉ chọn <strong>Google Photos</strong> → chọn định dạng <code>.zip</code>.
                  </p>
                </div>
                <a
                  href="https://takeout.google.com/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex shrink-0 items-center justify-center gap-2 rounded-2xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white shadow-md shadow-blue-600/20 hover:bg-blue-500 transition"
                >
                  <span>Mở Google Takeout</span>
                  <ExternalLink className="h-4 w-4" />
                </a>
              </div>
            </div>

            {/* Two Takeout Input Cards */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              {/* Card A: Ubuntu Server Import Folder */}
              <section className="flex flex-col justify-between rounded-3xl border border-zinc-200/80 dark:border-white/[0.08] bg-white dark:bg-zinc-900/60 p-5 shadow-sm">
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-emerald-500/12 text-emerald-600 dark:text-emerald-400">
                        <HardDrive className="h-5 w-5" />
                      </div>
                      <div>
                        <h2 className="text-base font-semibold">Quét thư mục trên máy chủ</h2>
                        <p className="text-xs text-zinc-500 dark:text-zinc-400">
                          Siêu nhanh cho kho hàng chục – trăm GB
                        </p>
                      </div>
                    </div>
                    <Button
                      variant="ghost"
                      size="xs"
                      loading={scanningFolder}
                      leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
                      onClick={() => loadFolderScan(true)}
                    >
                      Quét lại
                    </Button>
                  </div>

                  <p className="mt-3 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
                    Chép các tệp <code>.zip</code> Google Takeout (hoặc thư mục đã giải nén) vào thư mục{' '}
                    <code className="rounded bg-zinc-100 dark:bg-white/[0.07] px-1.5 py-0.5 text-zinc-800 dark:text-zinc-200">
                      ./data/import
                    </code>{' '}
                    trên máy chủ rồi bấm nhập ngay — không cần tải qua trình duyệt.
                  </p>

                  {/* Scanned entries */}
                  <div className="mt-4 space-y-2 max-h-56 overflow-y-auto pr-1">
                    {!scan ? (
                      <div className="rounded-2xl border border-dashed border-zinc-200 dark:border-white/10 p-4 text-center text-xs text-zinc-500">
                        Đang kiểm tra thư mục nhập...
                      </div>
                    ) : !hasServerContent ? (
                      <div className="rounded-2xl border border-dashed border-zinc-200 dark:border-white/10 bg-zinc-50/70 dark:bg-zinc-950/40 p-5 text-center">
                        <FolderOpen className="mx-auto h-7 w-7 text-zinc-400" />
                        <p className="mt-2 text-xs font-medium text-zinc-700 dark:text-zinc-300">
                          Chưa có tệp Takeout nào trong thư mục nhập
                        </p>
                        <p className="mt-1 text-[11px] text-zinc-500 dark:text-zinc-400">
                          Đặt các tệp <code>takeout-*.zip</code> vào <code>./data/import</code> rồi nhấn <strong>Quét lại</strong>.
                        </p>
                      </div>
                    ) : (
                      <>
                        {scan.entries.map((entry) => (
                          <div
                            key={entry.name}
                            className="flex items-center justify-between gap-3 rounded-2xl border border-zinc-200/80 dark:border-white/[0.07] bg-zinc-50/80 dark:bg-zinc-950/60 px-3.5 py-2.5"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              {entry.kind === 'zip' ? (
                                <FileArchive className="h-4 w-4 shrink-0 text-amber-500" />
                              ) : (
                                <FolderOpen className="h-4 w-4 shrink-0 text-blue-500" />
                              )}
                              <div className="min-w-0">
                                <div className="truncate text-xs font-semibold text-zinc-800 dark:text-zinc-100">
                                  {entry.name}
                                </div>
                                <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                                  {entry.kind === 'zip'
                                    ? formatBytes(entry.size_bytes)
                                    : `${entry.item_count} tệp · ${formatBytes(entry.size_bytes)}`}
                                </div>
                              </div>
                            </div>
                            <Button
                              size="xs"
                              variant="secondary"
                              loading={startingTarget === entry.name}
                              onClick={() => handleStartServerImport(entry.name)}
                            >
                              Nhập
                            </Button>
                          </div>
                        ))}
                        {scan.loose_media_count > 0 && (
                          <div className="rounded-xl bg-zinc-100/80 dark:bg-white/[0.04] px-3 py-2 text-xs text-zinc-600 dark:text-zinc-400">
                            + {scan.loose_media_count} ảnh/video nằm trực tiếp trong thư mục gốc
                          </div>
                        )}
                      </>
                    )}
                  </div>
                </div>

                {hasServerContent && (
                  <div className="mt-4 pt-3 border-t border-zinc-200/70 dark:border-white/[0.06]">
                    <Button
                      className="w-full"
                      loading={startingTarget === '__all__'}
                      leftIcon={<CloudDownload className="h-4 w-4" />}
                      onClick={() => handleStartServerImport(null)}
                    >
                      Nhập toàn bộ thư mục máy chủ
                    </Button>
                  </div>
                )}
              </section>

              {/* Card B: Upload Takeout .zip from browser */}
              <section className="flex flex-col justify-between rounded-3xl border border-zinc-200/80 dark:border-white/[0.08] bg-white dark:bg-zinc-900/60 p-5 shadow-sm">
                <div>
                  <div className="flex items-center gap-3">
                    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-indigo-500/12 text-indigo-600 dark:text-indigo-400">
                      <UploadCloud className="h-5 w-5" />
                    </div>
                    <div>
                      <h2 className="text-base font-semibold">Tải tệp .zip từ máy tính</h2>
                      <p className="text-xs text-zinc-500 dark:text-zinc-400">
                        Tiện lợi cho các gói Takeout nhỏ hoặc vừa
                      </p>
                    </div>
                  </div>

                  <input
                    ref={zipInputRef}
                    type="file"
                    accept=".zip,application/zip"
                    className="hidden"
                    onChange={(e) => handleZipFileSelected(e.target.files?.[0])}
                  />

                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      setZipDragging(true);
                    }}
                    onDragLeave={() => setZipDragging(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setZipDragging(false);
                      const dropped = e.dataTransfer.files?.[0];
                      handleZipFileSelected(dropped);
                    }}
                    onClick={() => !uploadingZip && zipInputRef.current?.click()}
                    className={`mt-4 flex flex-col items-center justify-center rounded-2xl border-2 border-dashed px-5 py-10 text-center transition cursor-pointer ${
                      zipDragging
                        ? 'border-blue-500 bg-blue-500/10'
                        : 'border-zinc-200 dark:border-white/10 bg-zinc-50/70 dark:bg-zinc-950/40 hover:border-blue-400/70 hover:bg-blue-500/[0.04]'
                    }`}
                  >
                    {uploadingZip ? (
                      <div className="w-full max-w-xs space-y-2.5">
                        <Loader2 className="mx-auto h-7 w-7 animate-spin text-blue-500" />
                        <div className="truncate text-xs font-semibold text-zinc-800 dark:text-zinc-100">
                          Đang tải lên {uploadingZip.name}
                        </div>
                        <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
                          <div
                            className="h-full rounded-full bg-gradient-to-r from-blue-500 to-indigo-500 transition-all duration-200"
                            style={{ width: `${uploadingZip.pct}%` }}
                          />
                        </div>
                        <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                          {uploadingZip.pct}% · {formatBytes(uploadingZip.loaded)} /{' '}
                          {formatBytes(uploadingZip.total)}
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-blue-500/10 text-blue-600 dark:text-blue-400">
                          <FileArchive className="h-6 w-6" />
                        </div>
                        <p className="mt-3 text-sm font-semibold text-zinc-800 dark:text-zinc-100">
                          Kéo thả tệp .zip Takeout vào đây
                        </p>
                        <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                          hoặc bấm để chọn tệp <code>takeout-*.zip</code> trên máy tính
                        </p>
                      </>
                    )}
                  </div>
                </div>

                <p className="mt-3 text-[11px] text-zinc-500 dark:text-zinc-400">
                  Mẹo: Nếu gói Takeout nặng hơn 500MB, hãy dùng <strong>Quét thư mục trên máy chủ</strong> ở bên trái để nhập nhanh và không bị giới hạn dung lượng trình duyệt.
                </p>
              </section>
            </div>

            {/* Takeout Options */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <SwitchRow
                checked={createAlbums}
                onChange={setCreateAlbums}
                icon={<FolderHeart className="h-4 w-4 text-blue-500" />}
                title="Tự động tạo lại Album"
                description="Giữ nguyên các album bạn đã tạo trên Google Photos"
                compact
              />
              <SwitchRow
                checked={preserveFavorites}
                onChange={setPreserveFavorites}
                icon={<Heart className="h-4 w-4 text-rose-500" />}
                title="Giữ đánh dấu Yêu thích"
                description="Tự gắn tim cho ảnh đã đánh dấu sao trên Google Photos"
                compact
              />
            </div>
          </div>
        )}

        {/* TAB 2: DIRECT GOOGLE PHOTOS PICKER API */}
        {tab === 'google' && (
          <div className="space-y-5">
            {/* Connection & Picker Card */}
            <section className="rounded-3xl border border-zinc-200/80 dark:border-white/[0.08] bg-white dark:bg-zinc-900/60 p-6 shadow-sm space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-center gap-3.5">
                  <div
                    className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl ${
                      googleStatus?.connected
                        ? 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400'
                        : 'bg-blue-500/12 text-blue-600 dark:text-blue-400'
                    }`}
                  >
                    <CloudDownload className="h-6 w-6" />
                  </div>
                  <div>
                    <h2 className="text-base font-semibold">
                      {googleStatus?.connected
                        ? 'Đã kết nối Google Photos'
                        : 'Kết nối tài khoản Google Photos'}
                    </h2>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">
                      {googleStatus?.connected
                        ? googleStatus.google_email || 'Tài khoản Google đã sẵn sàng chọn ảnh'
                        : 'Chọn trực tiếp ảnh & video trên Google Photos và kéo thẳng về máy chủ của bạn.'}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {googleStatus?.connected ? (
                    <>
                      <Button
                        loading={creatingPicker}
                        leftIcon={<Sparkles className="h-4 w-4" />}
                        onClick={handleOpenGooglePicker}
                      >
                        Chọn ảnh từ Google Photos
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        leftIcon={<Unlink className="h-4 w-4" />}
                        onClick={handleDisconnectGoogle}
                      >
                        Ngắt kết nối
                      </Button>
                    </>
                  ) : (
                    <Button
                      disabled={!googleStatus?.oauth_configured}
                      loading={connectingGoogle}
                      leftIcon={<Link2 className="h-4 w-4" />}
                      onClick={handleConnectGoogle}
                    >
                      Kết nối tài khoản Google
                    </Button>
                  )}
                </div>
              </div>

              {/* Active Picker Session Banner */}
              {activePicker && (
                <div className="rounded-2xl border border-blue-300/70 dark:border-blue-500/30 bg-blue-50/80 dark:bg-blue-950/35 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <Loader2 className="mt-0.5 h-5 w-5 shrink-0 animate-spin text-blue-600 dark:text-blue-400" />
                    <div>
                      <div className="text-sm font-semibold text-blue-800 dark:text-blue-200">
                        Đang chờ bạn chọn ảnh trên Google Photos...
                      </div>
                      <p className="mt-0.5 text-xs text-blue-700/80 dark:text-blue-300/80">
                        Hãy chọn ảnh/video trong tab Google vừa mở rồi bấm <strong>Xong (Done)</strong>. Máy chủ sẽ tự động bắt đầu kéo ảnh về ngay!
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Button
                      size="xs"
                      variant="secondary"
                      leftIcon={<ExternalLink className="h-3.5 w-3.5" />}
                      onClick={() =>
                        window.open(activePicker.picker_uri, '_blank', 'noopener,noreferrer')
                      }
                    >
                      Mở lại trang chọn
                    </Button>
                    <Button
                      size="xs"
                      loading={syncingPicker}
                      onClick={handleManualSyncPicker}
                    >
                      Đã chọn xong
                    </Button>
                  </div>
                </div>
              )}

              {/* OAuth Config Bar */}
              <div className="border-t border-zinc-200/70 dark:border-white/[0.06] pt-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs text-zinc-600 dark:text-zinc-400">
                    <KeyRound className="h-3.5 w-3.5" />
                    <span>
                      Trạng thái cấu hình Google OAuth:{' '}
                      <strong
                        className={
                          googleStatus?.oauth_configured
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-amber-600 dark:text-amber-400'
                        }
                      >
                        {googleStatus?.oauth_configured ? 'Đã sẵn sàng' : 'Chưa cấu hình'}
                      </strong>
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      size="xs"
                      variant="ghost"
                      leftIcon={<HelpCircle className="h-3.5 w-3.5" />}
                      onClick={() => setGuideModalOpen(true)}
                    >
                      Hướng dẫn lấy mã Google (3 phút)
                    </Button>
                    {isAdmin && (
                      <Button
                        size="xs"
                        variant="secondary"
                        onClick={() => setShowOAuthForm((v) => !v)}
                      >
                        {showOAuthForm ? 'Thu gọn' : 'Chỉnh sửa mã OAuth'}
                      </Button>
                    )}
                  </div>
                </div>

                {!isAdmin && !googleStatus?.oauth_configured && (
                  <p className="mt-3 text-xs text-amber-600 dark:text-amber-400">
                    Quản trị viên chưa cấu hình mã Google OAuth cho máy chủ này. Bạn có thể dùng tab{' '}
                    <strong>Google Takeout</strong> ngay mà không cần cấu hình gì thêm.
                  </p>
                )}

                {isAdmin && showOAuthForm && (
                  <form
                    onSubmit={handleSaveOAuthConfig}
                    className="mt-4 space-y-3 rounded-2xl border border-zinc-200/80 dark:border-white/[0.07] bg-zinc-50/70 dark:bg-zinc-950/50 p-4"
                  >
                    <div>
                      <label className="mb-1 block text-xs font-medium text-zinc-600 dark:text-zinc-400">
                        Authorized Redirect URI (copy dán vào Google Cloud Console)
                      </label>
                      <div className="flex items-center gap-2">
                        <div className="flex-1 truncate rounded-xl border border-zinc-200 dark:border-white/10 bg-white dark:bg-zinc-900 px-3 py-2 font-mono text-xs text-zinc-700 dark:text-zinc-300">
                          {googleStatus?.redirect_uri ||
                            apiUrl('/api/v1/import/google/callback')}
                        </div>
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          leftIcon={<Copy className="h-3.5 w-3.5" />}
                          onClick={() =>
                            copyText(
                              googleStatus?.redirect_uri ||
                                apiUrl('/api/v1/import/google/callback'),
                              'Redirect URI',
                            )
                          }
                        >
                          Sao chép
                        </Button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <TextField
                        label="Google Client ID"
                        placeholder="xxxx.apps.googleusercontent.com"
                        value={clientId}
                        onChange={(e) => setClientId(e.target.value)}
                      />
                      <TextField
                        label="Google Client Secret"
                        type="password"
                        placeholder={
                          googleStatus?.has_client_secret
                            ? 'Đã lưu (để trống nếu giữ nguyên)'
                            : 'GOCSPX-...'
                        }
                        value={clientSecret}
                        onChange={(e) => setClientSecret(e.target.value)}
                      />
                    </div>

                    <div className="flex justify-end">
                      <Button type="submit" size="sm" loading={savingOAuth}>
                        Lưu cấu hình Google
                      </Button>
                    </div>
                  </form>
                )}
              </div>
            </section>
          </div>
        )}

        {/* PROGRESS & IMPORT HISTORY */}
        <section className="rounded-3xl border border-zinc-200/80 dark:border-white/[0.08] bg-white dark:bg-zinc-900/60 p-5 shadow-sm">
          <div className="flex items-center justify-between gap-3 mb-4">
            <div>
              <h2 className="text-base font-semibold">Tiến độ &amp; Lịch sử nhập</h2>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Quá trình giải nén, lọc trùng và nhận diện AI chạy hoàn toàn ở nền trên máy chủ.
              </p>
            </div>
            <Button
              variant="ghost"
              size="xs"
              leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
              onClick={loadSessions}
            >
              Làm mới
            </Button>
          </div>

          {sessions.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-zinc-200 dark:border-white/10 py-10 text-center text-sm text-zinc-500 dark:text-zinc-400">
              Chưa có đợt nhập Google Photos nào. Hãy chọn một cách ở phía trên để bắt đầu!
            </div>
          ) : (
            <div className="space-y-3">
              {sessions.map((s) => {
                const isRunning = s.status === 'running' || s.status === 'queued';
                const pct =
                  s.total_files > 0
                    ? Math.min(100, Math.round((s.processed_files / s.total_files) * 100))
                    : s.status === 'completed'
                      ? 100
                      : 0;
                const sourceBadge =
                  s.source === 'google_picker'
                    ? 'Google Photos trực tiếp'
                    : s.source === 'takeout_zip'
                      ? 'Takeout ZIP'
                      : 'Thư mục máy chủ';

                return (
                  <div
                    key={s.id}
                    className="rounded-2xl border border-zinc-200/80 dark:border-white/[0.07] bg-zinc-50/80 dark:bg-zinc-950/60 p-4 transition"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-3 min-w-0">
                        <div className="mt-0.5 shrink-0">
                          {isRunning ? (
                            <Loader2 className="h-5 w-5 animate-spin text-blue-500" />
                          ) : s.status === 'completed' ? (
                            <CheckCircle2 className="h-5 w-5 text-emerald-500" />
                          ) : (
                            <AlertCircle className="h-5 w-5 text-rose-500" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="truncate text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                              {s.label || 'Đợt nhập ảnh'}
                            </span>
                            <span className="rounded-full bg-zinc-200/80 dark:bg-white/[0.08] px-2 py-0.5 text-[11px] font-medium text-zinc-600 dark:text-zinc-300">
                              {sourceBadge}
                            </span>
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-500 dark:text-zinc-400">
                            <span>{formatDateTime(s.created_at)}</span>
                            <span className="font-medium text-emerald-600 dark:text-emerald-400">
                              Đã nhập: {s.imported_count}
                            </span>
                            {s.skipped_duplicate_count > 0 && (
                              <span className="text-amber-600 dark:text-amber-400">
                                Bỏ qua trùng: {s.skipped_duplicate_count}
                              </span>
                            )}
                            {s.albums_created > 0 && (
                              <span className="text-blue-600 dark:text-blue-400">
                                Album mới: {s.albums_created}
                              </span>
                            )}
                            {s.failed_count > 0 && (
                              <span className="text-rose-600 dark:text-rose-400">
                                Lỗi: {s.failed_count}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      {!isRunning && (
                        <button
                          type="button"
                          onClick={() => handleDeleteSession(s.id)}
                          title="Xóa khỏi lịch sử"
                          className="rounded-xl p-1.5 text-zinc-400 hover:bg-zinc-200/70 hover:text-zinc-700 dark:hover:bg-white/10 dark:hover:text-zinc-200 transition cursor-pointer"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>

                    {isRunning && (
                      <div className="mt-3 space-y-1.5">
                        <div className="flex items-center justify-between text-xs text-zinc-600 dark:text-zinc-400">
                          <span className="truncate max-w-[75%]">
                            {s.status === 'queued'
                              ? 'Đang chờ bắt đầu...'
                              : s.current_item
                                ? `Đang xử lý: ${s.current_item}`
                                : 'Đang quét danh sách tệp...'}
                          </span>
                          <span className="font-semibold tabular-nums">
                            {s.total_files > 0
                              ? `${s.processed_files}/${s.total_files} (${pct}%)`
                              : '...'}
                          </span>
                        </div>
                        <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
                          <div
                            className="h-full rounded-full bg-gradient-to-r from-blue-500 via-indigo-500 to-cyan-500 transition-all duration-300"
                            style={{ width: `${Math.max(pct, 6)}%` }}
                          />
                        </div>
                      </div>
                    )}

                    {s.error_message && (
                      <div className="mt-2.5 rounded-xl bg-rose-500/10 px-3 py-2 text-xs text-rose-600 dark:text-rose-400">
                        {s.error_message}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Google Cloud OAuth Setup Guide Modal */}
      <Modal
        open={guideModalOpen}
        onClose={() => setGuideModalOpen(false)}
        title="Hướng dẫn tạo mã kết nối Google Photos (miễn phí)"
        maxWidthClass="max-w-lg"
      >
        <div className="space-y-3 text-sm text-zinc-600 dark:text-zinc-300 leading-relaxed">
          <p>
            Chỉ cần thiết lập 1 lần duy nhất trên tài khoản Google cá nhân của bạn (hoàn toàn miễn phí):
          </p>
          <ol className="list-decimal pl-5 space-y-2.5 text-xs sm:text-sm">
            <li>
              Truy cập{' '}
              <a
                href="https://console.cloud.google.com/"
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold text-blue-600 dark:text-blue-400 underline"
              >
                Google Cloud Console
              </a>{' '}
              → tạo một dự án mới (ví dụ: <em>mephotos</em>).
            </li>
            <li>
              Vào <strong>APIs &amp; Services → Library</strong> → tìm và bấm <strong>Enable</strong> cho{' '}
              <strong>Google Photos Picker API</strong>.
            </li>
            <li>
              Vào <strong>OAuth consent screen</strong> → chọn <strong>External</strong> → điền tên ứng dụng → ở mục <strong>Test users</strong>, thêm chính địa chỉ Gmail của bạn (như vậy không cần gửi Google duyệt ứng dụng).
            </li>
            <li>
              Vào <strong>Credentials → Create Credentials → OAuth client ID</strong> → chọn loại{' '}
              <strong>Web application</strong> → dán dòng <em>Authorized Redirect URI</em> hiển thị ở màn hình trước vào mục{' '}
              <strong>Authorized redirect URIs</strong>.
            </li>
            <li>
              Copy <strong>Client ID</strong> và <strong>Client Secret</strong> dán vào form cấu hình là xong!
            </li>
          </ol>
          <div className="pt-2 flex justify-end">
            <Button onClick={() => setGuideModalOpen(false)}>Đã hiểu</Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
