import { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Clipboard,
  Film,
  FolderHeart,
  FolderOpen,
  ImagePlus,
  Loader2,
  Minimize2,
  Sparkles,
  Tag as TagIcon,
  UploadCloud,
  X,
  XCircle,
  Zap,
} from 'lucide-react';
import { api } from '../lib/api';
import { formatBytes } from '../lib/format';
import type { AlbumWithCount } from '../types/api';
import type { UploadTask } from './UploadQueue';
import { Button, SelectMenu, TextField } from './ui';

interface Props {
  open: boolean;
  tasks: UploadTask[];
  onClose: () => void;
  onAddFiles: (files: FileList | File[]) => void;
  onRemoveTask: (id: string) => void;
  onStartUpload: (options: { albumId?: string; tagName?: string }) => void;
  onClearFinished: () => void;
}

export function UploadStudioModal({
  open,
  tasks,
  onClose,
  onAddFiles,
  onRemoveTask,
  onStartUpload,
  onClearFinished,
}: Props) {
  const fileRef = useRef<HTMLInputElement>(null);
  const folderRef = useRef<HTMLInputElement>(null);
  const [localDrag, setLocalDrag] = useState(false);
  const [albums, setAlbums] = useState<AlbumWithCount[]>([]);
  const [albumId, setAlbumId] = useState('');
  const [tagName, setTagName] = useState('');

  useEffect(() => {
    if (!open) return;
    api
      .listAlbums()
      .then(setAlbums)
      .catch(() => {});
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const queuedTasks = tasks.filter((t) => t.status === 'queued');
  const activeTasks = tasks.filter((t) => t.status === 'uploading' || t.status === 'processing');
  const doneTasks = tasks.filter((t) => t.status === 'done');
  const totalBytes = tasks.reduce((s, t) => s + t.sizeBytes, 0);
  const liveSpeed = activeTasks.reduce((s, t) => s + (t.status === 'uploading' ? t.speedBps : 0), 0);

  return (
    <div
      className="fixed inset-0 z-[75] flex items-end md:items-center justify-center bg-black/50 dark:bg-black/75 glass-panel p-0 md:p-6 select-none"
      onClick={onClose}
    >
      {/* Hidden inputs supporting BOTH images & videos */}
      <input
        ref={fileRef}
        type="file"
        accept="image/*,video/*"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files) onAddFiles(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={folderRef}
        type="file"
        accept="image/*,video/*"
        multiple
        webkitdirectory=""
        className="hidden"
        onChange={(e) => {
          if (e.target.files) onAddFiles(e.target.files);
          e.target.value = '';
        }}
      />

      <div
        onClick={(e) => e.stopPropagation()}
        onDragOver={(e) => {
          e.preventDefault();
          setLocalDrag(true);
        }}
        onDragLeave={() => setLocalDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setLocalDrag(false);
          if (e.dataTransfer.files?.length) onAddFiles(e.dataTransfer.files);
        }}
        className="animate-sheet-up md:animate-modal-in relative flex max-h-[92dvh] md:max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-t-[1.75rem] md:rounded-[1.75rem] border-t md:border border-zinc-200/90 dark:border-white/[0.12] bg-white/95 dark:bg-zinc-900/95 text-zinc-900 dark:text-zinc-100 pb-[env(safe-area-inset-bottom)] md:pb-0 shadow-2xl"
      >
        <div className="mx-auto mt-2.5 h-1.5 w-10 rounded-full bg-zinc-300 dark:bg-white/20 md:hidden" />
        <div className="pointer-events-none absolute -top-24 left-1/2 -translate-x-1/2 h-48 w-[520px] rounded-full bg-gradient-to-r from-sky-500/15 via-blue-600/15 to-violet-600/15 blur-3xl" />

        {/* Header */}
        <div className="relative flex items-center justify-between border-b border-zinc-200/80 dark:border-white/[0.08] px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-gradient-to-br from-sky-500 to-indigo-600 text-white shadow-lg shadow-blue-600/25">
              <UploadCloud className="h-5 w-5" />
            </div>
            <div>
              <h2 className="font-display text-xl font-semibold text-zinc-900 dark:text-white">
                Tải ảnh &amp; video lên
              </h2>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Lưu giữ chất lượng gốc và tự động sắp xếp theo thời gian
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            {activeTasks.length > 0 && (
              <Button
                variant="secondary"
                size="xs"
                leftIcon={<Minimize2 className="h-3.5 w-3.5" />}
                onClick={onClose}
              >
                Chạy ngầm
              </Button>
            )}
            <Button variant="ghost" size="icon" onClick={onClose} aria-label="Đóng">
              <X className="h-4 w-4" />
            </Button>
          </div>
        </div>

        {/* Body */}
        <div className="relative flex-1 overflow-y-auto p-6 space-y-5">
          <div
            onClick={() => fileRef.current?.click()}
            className={`group relative overflow-hidden rounded-3xl border-2 border-dashed transition-all duration-300 cursor-pointer ${
              localDrag
                ? 'border-blue-500 bg-blue-500/10 scale-[1.01] shadow-[0_0_50px_rgba(59,130,246,0.2)]'
                : 'border-zinc-300 dark:border-white/[0.12] bg-zinc-50/90 dark:bg-zinc-950/60 hover:border-blue-500/60 hover:bg-blue-50/40 dark:hover:bg-zinc-950/85'
            } ${tasks.length === 0 ? 'py-12 px-6' : 'py-5 px-5'}`}
          >
            <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_0%,rgba(59,130,246,0.12),transparent_65%)] opacity-70 group-hover:opacity-100 transition-opacity" />

            {tasks.length === 0 ? (
              <div className="relative flex flex-col items-center text-center">
                <div className="relative mb-5 flex h-24 w-44 items-center justify-center">
                  <div
                    style={{ '--r': '-14deg' } as React.CSSProperties}
                    className="animate-float absolute left-4 h-16 w-14 rounded-2xl border border-zinc-200 dark:border-white/15 bg-gradient-to-br from-rose-500/30 via-fuchsia-500/20 to-indigo-500/30 shadow-xl"
                  />
                  <div
                    style={{ '--r': '14deg', animationDelay: '0.8s' } as React.CSSProperties}
                    className="animate-float absolute right-4 h-16 w-14 rounded-2xl border border-zinc-200 dark:border-white/15 bg-gradient-to-br from-cyan-400/30 via-sky-500/20 to-blue-600/30 shadow-xl"
                  />
                  <div className="relative z-10 flex h-18 w-18 items-center justify-center rounded-3xl border border-blue-400/40 bg-gradient-to-br from-blue-500 to-indigo-600 text-white shadow-2xl shadow-blue-600/35 transition-transform duration-300 group-hover:scale-110">
                    <ImagePlus className="h-8 w-8" />
                  </div>
                </div>

                <h3 className="font-display text-2xl font-semibold text-zinc-900 dark:text-white">
                  Kéo thả ảnh, video hoặc cả thư mục vào đây
                </h3>
                <p className="mt-2 max-w-md text-sm text-zinc-500 dark:text-zinc-400">
                  Hỗ trợ tải nhiều tệp cùng lúc (tối đa 512MB/tệp), giữ nguyên file gốc và tự động
                  sắp xếp theo ngày chụp.
                </p>

                <div
                  className="mt-5 flex flex-wrap items-center justify-center gap-2.5"
                  onClick={(e) => e.stopPropagation()}
                >
                  <Button
                    className="cta-sheen"
                    leftIcon={<ImagePlus className="h-4 w-4" />}
                    onClick={() => fileRef.current?.click()}
                  >
                    Chọn ảnh / video
                  </Button>
                  <Button
                    variant="secondary"
                    leftIcon={<FolderOpen className="h-4 w-4" />}
                    onClick={() => folderRef.current?.click()}
                  >
                    Chọn cả thư mục
                  </Button>
                </div>

                <div className="mt-5 flex flex-wrap items-center justify-center gap-3 text-xs text-zinc-500">
                  <span className="inline-flex items-center gap-1">
                    <Clipboard className="h-3.5 w-3.5 text-blue-500" /> Dán nhanh Ctrl+V
                  </span>
                  <span>·</span>
                  <span className="inline-flex items-center gap-1">
                    <Film className="h-3.5 w-3.5 text-violet-500" /> MP4 / MOV / WebM
                  </span>
                  <span>·</span>
                  <span className="inline-flex items-center gap-1">
                    <Zap className="h-3.5 w-3.5 text-amber-500" /> Tự loại bỏ ảnh trùng
                  </span>
                </div>
              </div>
            ) : (
              <div className="relative flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-blue-500/15 text-blue-500">
                    <ImagePlus className="h-5 w-5" />
                  </div>
                  <div>
                    <div className="text-sm font-medium text-zinc-900 dark:text-white">
                      Thả thêm ảnh / video hoặc nhấn để bổ sung
                    </div>
                    <div className="text-xs text-zinc-500 dark:text-zinc-400">
                      Đã chọn {tasks.length} tệp · Tổng {formatBytes(totalBytes)}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
                  <Button
                    variant="secondary"
                    size="xs"
                    leftIcon={<ImagePlus className="h-3.5 w-3.5" />}
                    onClick={() => fileRef.current?.click()}
                  >
                    Thêm tệp
                  </Button>
                  <Button
                    variant="secondary"
                    size="xs"
                    leftIcon={<FolderOpen className="h-3.5 w-3.5" />}
                    onClick={() => folderRef.current?.click()}
                  >
                    Thêm thư mục
                  </Button>
                </div>
              </div>
            )}
          </div>

          {/* Batch Smart Options */}
          {queuedTasks.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-2xl border border-zinc-200/80 dark:border-white/[0.08] bg-zinc-50/80 dark:bg-zinc-950/55 p-4">
              <SelectMenu
                label="Tự động thêm vào Album (tùy chọn)"
                value={albumId}
                onChange={setAlbumId}
                placeholder="Chỉ lưu vào Dòng thời gian"
                options={[
                  {
                    value: '',
                    label: 'Chỉ lưu vào Dòng thời gian',
                    description: 'Không gắn vào album nào',
                  },
                  ...albums.map((a) => ({
                    value: a.id,
                    label: a.title,
                    description: `${a.item_count} mục hiện có`,
                    icon: <FolderHeart className="h-3.5 w-3.5 text-blue-500" />,
                  })),
                ]}
              />
              <TextField
                label="Gắn thẻ hàng loạt (tùy chọn)"
                leftIcon={<TagIcon className="h-3.5 w-3.5" />}
                value={tagName}
                onChange={(e) => setTagName(e.target.value)}
                placeholder="VD: da-lat-2026"
              />
            </div>
          )}

          {/* Visual Staging Grid */}
          {tasks.length > 0 && (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
              {tasks.map((task, idx) => (
                <div
                  key={task.id}
                  style={{ animationDelay: `${Math.min(idx * 30, 240)}ms` }}
                  className="animate-tile-in group relative overflow-hidden rounded-2xl border border-zinc-200/90 dark:border-white/[0.09] bg-zinc-50 dark:bg-zinc-950"
                >
                  <div className="relative aspect-square overflow-hidden bg-zinc-200 dark:bg-zinc-900">
                    {task.isVideo ? (
                      <>
                        {task.previewUrl ? (
                          <video
                            src={task.previewUrl}
                            muted
                            preload="metadata"
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center text-zinc-500">
                            <Film className="h-8 w-8" />
                          </div>
                        )}
                        <span className="absolute bottom-2 left-2 inline-flex items-center gap-1 rounded-full bg-black/70 px-2 py-0.5 text-[10px] font-semibold text-white">
                          <Film className="h-3 w-3" /> Video
                        </span>
                      </>
                    ) : task.previewUrl ? (
                      <img
                        src={task.previewUrl}
                        alt={task.filename}
                        className={`h-full w-full object-cover transition duration-300 ${
                          task.status === 'uploading' ? 'scale-105 brightness-75' : ''
                        }`}
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-zinc-500">
                        <ImagePlus className="h-7 w-7" />
                      </div>
                    )}

                    {task.status === 'queued' && (
                      <button
                        type="button"
                        onClick={() => onRemoveTask(task.id)}
                        className="absolute top-2 right-2 flex h-6 w-6 items-center justify-center rounded-full bg-black/70 text-white opacity-0 group-hover:opacity-100 hover:bg-red-500 transition cursor-pointer"
                        aria-label="Xóa khỏi hàng đợi"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}

                    {task.status === 'uploading' && (
                      <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/45 glass-panel">
                        <div className="relative flex h-12 w-12 items-center justify-center">
                          <svg width={48} height={48} className="-rotate-90">
                            <circle
                              cx={24}
                              cy={24}
                              r={20}
                              stroke="rgba(255,255,255,0.25)"
                              strokeWidth={3.5}
                              fill="none"
                            />
                            <circle
                              cx={24}
                              cy={24}
                              r={20}
                              stroke="#38bdf8"
                              strokeWidth={3.5}
                              strokeLinecap="round"
                              fill="none"
                              strokeDasharray={125.6}
                              strokeDashoffset={125.6 - (task.progress / 100) * 125.6}
                              className="transition-all duration-150"
                            />
                          </svg>
                          <span className="absolute text-[11px] font-bold text-white">
                            {task.progress}%
                          </span>
                        </div>
                      </div>
                    )}

                    {task.status === 'processing' && (
                      <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 bg-violet-950/60 glass-panel text-violet-100">
                        <Loader2 className="h-5 w-5 animate-spin" />
                        <span className="inline-flex items-center gap-1 text-[10px] font-semibold">
                          <Sparkles className="h-3 w-3" /> Đang xử lý
                        </span>
                      </div>
                    )}

                    {task.status === 'done' && (
                      <div className="animate-check-pop absolute top-2 right-2 flex h-6 w-6 items-center justify-center rounded-full bg-emerald-500 text-white shadow-lg">
                        <CheckCircle2 className="h-4 w-4" />
                      </div>
                    )}

                    {task.status === 'error' && (
                      <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-red-950/75 p-2 text-center text-red-100">
                        <XCircle className="h-5 w-5 text-red-400" />
                        <span className="text-[10px] line-clamp-2">{task.error}</span>
                      </div>
                    )}
                  </div>

                  <div className="px-2.5 py-2">
                    <div className="truncate text-xs font-medium text-zinc-800 dark:text-zinc-200">
                      {task.filename}
                    </div>
                    <div className="mt-0.5 flex items-center justify-between text-[11px] text-zinc-500">
                      <span>{formatBytes(task.sizeBytes)}</span>
                      <span className="font-medium">
                        {task.status === 'queued' && 'Chờ tải'}
                        {task.status === 'uploading' && 'Đang gửi'}
                        {task.status === 'processing' && 'Tối ưu'}
                        {task.status === 'done' && <span className="text-emerald-500">Xong</span>}
                        {task.status === 'error' && <span className="text-red-500">Lỗi</span>}
                      </span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="relative flex flex-wrap items-center justify-between gap-3 border-t border-zinc-200/80 dark:border-white/[0.08] bg-zinc-50/90 dark:bg-zinc-950/70 px-6 py-4">
          <div className="text-xs text-zinc-500 dark:text-zinc-400">
            {activeTasks.length > 0 ? (
              <span className="inline-flex items-center gap-2 text-blue-600 dark:text-blue-300 font-medium">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Đang tải {activeTasks.length} tệp
                {liveSpeed > 0 ? ` · ${formatBytes(liveSpeed)}/s` : ''}
              </span>
            ) : tasks.length > 0 ? (
              <span>
                {queuedTasks.length > 0
                  ? `${queuedTasks.length} tệp sẵn sàng (${formatBytes(totalBytes)})`
                  : `Đã hoàn tất ${doneTasks.length}/${tasks.length} tệp`}
              </span>
            ) : (
              <span>Mọi ảnh và video gốc đều được lưu giữ nguyên vẹn</span>
            )}
          </div>

          <div className="flex items-center gap-2">
            {doneTasks.length > 0 && activeTasks.length === 0 && (
              <Button variant="ghost" size="sm" onClick={onClearFinished}>
                Dọn danh sách
              </Button>
            )}
            {queuedTasks.length > 0 ? (
              <Button
                className="cta-sheen bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500"
                leftIcon={<UploadCloud className="h-4 w-4" />}
                onClick={() =>
                  onStartUpload({
                    albumId: albumId || undefined,
                    tagName: tagName.trim() || undefined,
                  })
                }
              >
                Tải lên {queuedTasks.length} tệp
              </Button>
            ) : (
              <Button variant="secondary" size="sm" onClick={onClose}>
                {activeTasks.length > 0 ? 'Thu nhỏ & tiếp tục xem' : 'Đóng'}
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
