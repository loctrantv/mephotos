import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Film,
  ImagePlus,
  Loader2,
  Maximize2,
  Sparkles,
  UploadCloud,
  X,
  XCircle,
} from 'lucide-react';
import { formatBytes } from '../lib/format';

export interface UploadTask {
  id: string;
  file: File;
  filename: string;
  sizeBytes: number;
  isVideo: boolean;
  previewUrl: string;
  progress: number;
  loadedBytes: number;
  speedBps: number;
  status: 'queued' | 'uploading' | 'processing' | 'done' | 'error';
  mediaId?: string;
  error?: string;
}

interface Props {
  tasks: UploadTask[];
  studioOpen: boolean;
  onDropFiles: (files: FileList | File[]) => void;
  onOpenStudio: () => void;
  onClearDone: () => void;
}

function CircularProgress({
  progress,
  size = 30,
  stroke = 3,
}: {
  progress: number;
  size?: number;
  stroke?: number;
}) {
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (Math.min(100, Math.max(0, progress)) / 100) * circumference;

  return (
    <svg width={size} height={size} className="-rotate-90 shrink-0">
      <circle
        cx={size / 2}
        cy={size / 2}
        r={radius}
        stroke="currentColor"
        strokeWidth={stroke}
        fill="none"
        className="text-zinc-200 dark:text-white/15"
      />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={radius}
        stroke="url(#mephotos-ring-grad)"
        strokeWidth={stroke}
        strokeLinecap="round"
        fill="none"
        strokeDasharray={circumference}
        strokeDashoffset={offset}
        className="transition-all duration-200 ease-out"
      />
      <defs>
        <linearGradient id="mephotos-ring-grad" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#38bdf8" />
          <stop offset="100%" stopColor="#818cf8" />
        </linearGradient>
      </defs>
    </svg>
  );
}

export function UploadQueue({ tasks, studioOpen, onDropFiles, onOpenStudio, onClearDone }: Props) {
  const [dragging, setDragging] = useState(false);
  const [minimized, setMinimized] = useState(false);

  useEffect(() => {
    let depth = 0;
    const onDragEnter = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes('Files')) return;
      e.preventDefault();
      depth++;
      setDragging(true);
    };
    const onDragOver = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes('Files')) return;
      e.preventDefault();
    };
    const onDragLeave = (e: DragEvent) => {
      e.preventDefault();
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDragging(false);
    };
    const onDrop = (e: DragEvent) => {
      e.preventDefault();
      depth = 0;
      setDragging(false);
      if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
        onDropFiles(e.dataTransfer.files);
      }
    };
    const onPaste = (e: ClipboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement
      ) {
        return;
      }
      const files = Array.from(e.clipboardData?.files || []).filter(
        (f) => f.type.startsWith('image/') || f.type.startsWith('video/'),
      );
      if (files.length > 0) {
        e.preventDefault();
        onDropFiles(files);
      }
    };

    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    window.addEventListener('paste', onPaste);
    return () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
      window.removeEventListener('paste', onPaste);
    };
  }, [onDropFiles]);

  const activeTasks = tasks.filter((t) => t.status === 'uploading' || t.status === 'processing');
  const activeCount = activeTasks.length;
  const doneCount = tasks.filter((t) => t.status === 'done').length;

  const totalBytes = tasks.reduce((s, t) => s + t.sizeBytes, 0);
  const loadedBytes = tasks.reduce(
    (s, t) => s + (t.status === 'done' || t.status === 'processing' ? t.sizeBytes : t.loadedBytes),
    0,
  );
  const overallPct = totalBytes > 0 ? Math.round((loadedBytes / totalBytes) * 100) : 0;
  const currentSpeed = activeTasks.reduce((s, t) => s + (t.status === 'uploading' ? t.speedBps : 0), 0);

  return (
    <>
      {/* Full-viewport Adaptive Aurora Dropzone */}
      {dragging && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-white/75 dark:bg-zinc-950/80 glass-panel p-6 select-none">
          <div className="animate-aurora pointer-events-none absolute h-[420px] w-[620px] rounded-full bg-gradient-to-tr from-blue-600/30 via-indigo-500/20 to-cyan-400/25 blur-3xl" />

          <div className="animate-modal-in relative flex flex-col items-center justify-center rounded-[2rem] border border-blue-500/40 bg-white/90 dark:bg-zinc-900/80 px-12 py-14 text-center shadow-[0_0_80px_rgba(59,130,246,0.22)] max-w-lg w-full">
            <div className="relative mb-6 flex h-24 w-40 items-center justify-center">
              <div
                style={{ '--r': '-12deg' } as React.CSSProperties}
                className="animate-float absolute left-2 h-16 w-14 rounded-2xl border border-zinc-200 dark:border-white/15 bg-gradient-to-br from-violet-500/35 to-indigo-600/35 shadow-lg"
              />
              <div
                style={{ '--r': '12deg', animationDelay: '0.6s' } as React.CSSProperties}
                className="animate-float absolute right-2 h-16 w-14 rounded-2xl border border-zinc-200 dark:border-white/15 bg-gradient-to-br from-cyan-400/35 to-blue-600/35 shadow-lg"
              />
              <div className="relative z-10 flex h-20 w-20 items-center justify-center rounded-3xl border border-blue-400/50 bg-gradient-to-br from-blue-500 to-indigo-600 text-white shadow-2xl shadow-blue-500/40">
                <UploadCloud className="h-9 w-9" />
              </div>
            </div>

            <h3 className="font-display text-2xl font-semibold text-zinc-900 dark:text-white">
              Thả ảnh hoặc video để tải lên ngay
            </h3>
            <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-300">
              Giữ nguyên chất lượng gốc · Tự động loại bỏ ảnh trùng lặp
            </p>
            <div className="mt-5 flex flex-wrap justify-center gap-2 text-xs font-medium text-blue-600 dark:text-blue-200">
              <span className="rounded-full border border-blue-500/30 bg-blue-500/12 px-3 py-1">
                JPEG / PNG / WebP
              </span>
              <span className="rounded-full border border-violet-500/30 bg-violet-500/12 text-violet-600 dark:text-violet-200 px-3 py-1">
                MP4 / MOV / WebM
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Pro Floating Upload Dock */}
      {!studioOpen && tasks.length > 0 && (
        <div className="animate-toast-in fixed bottom-[calc(4.9rem+env(safe-area-inset-bottom))] md:bottom-5 left-3 right-3 sm:left-auto sm:right-4 z-40 sm:w-[340px] overflow-hidden rounded-3xl border border-zinc-200/90 dark:border-white/[0.12] bg-white/95 dark:bg-zinc-900/92 text-zinc-900 dark:text-zinc-100 glass-panel shadow-2xl select-none">
          <div className="flex items-center justify-between gap-2 border-b border-zinc-200/70 dark:border-white/[0.07] px-4 py-3">
            <div className="flex items-center gap-3 min-w-0">
              {activeCount > 0 ? (
                <div className="relative flex items-center justify-center">
                  <CircularProgress progress={overallPct} size={32} stroke={3} />
                  <span className="absolute text-[9px] font-bold text-blue-500">{overallPct}%</span>
                </div>
              ) : (
                <div className="animate-check-pop flex h-8 w-8 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-500">
                  <CheckCircle2 className="h-4 w-4" />
                </div>
              )}

              <div className="min-w-0">
                <div className="truncate text-xs font-semibold">
                  {activeCount > 0
                    ? `Đang xử lý ${activeCount} tệp...`
                    : `Hoàn tất ${doneCount}/${tasks.length} tệp`}
                </div>
                <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                  {currentSpeed > 0
                    ? `${formatBytes(currentSpeed)}/s · ${formatBytes(loadedBytes)} / ${formatBytes(totalBytes)}`
                    : `${formatBytes(totalBytes)}`}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={onOpenStudio}
                className="rounded-xl p-1.5 text-zinc-500 hover:bg-zinc-200/60 dark:text-zinc-400 dark:hover:bg-white/10 hover:text-blue-500 transition cursor-pointer"
                aria-label="Mở Upload Studio"
              >
                <Maximize2 className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setMinimized((m) => !m)}
                className="rounded-xl p-1.5 text-zinc-500 hover:bg-zinc-200/60 dark:text-zinc-400 dark:hover:bg-white/10 transition cursor-pointer"
                aria-label="Thu gọn"
              >
                {minimized ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
              </button>
              {activeCount === 0 && (
                <button
                  type="button"
                  onClick={onClearDone}
                  className="rounded-xl p-1.5 text-zinc-500 hover:bg-zinc-200/60 dark:text-zinc-400 dark:hover:bg-white/10 transition cursor-pointer"
                  aria-label="Đóng"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>

          {!minimized && (
            <div className="max-h-64 overflow-y-auto divide-y divide-zinc-200/60 dark:divide-white/[0.05]">
              {tasks.map((task) => (
                <div key={task.id} className="flex items-center gap-3 px-3.5 py-2.5">
                  <div className="relative h-10 w-10 shrink-0 overflow-hidden rounded-xl border border-zinc-200 dark:border-white/10 bg-zinc-100 dark:bg-zinc-800">
                    {task.isVideo ? (
                      <div className="flex h-full w-full items-center justify-center bg-indigo-500/15 text-indigo-500">
                        <Film className="h-4 w-4" />
                      </div>
                    ) : task.previewUrl ? (
                      <img src={task.previewUrl} alt="" className="h-full w-full object-cover" />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-zinc-400">
                        <ImagePlus className="h-4 w-4" />
                      </div>
                    )}
                    {task.status === 'processing' && (
                      <div className="absolute inset-0 flex items-center justify-center bg-black/45">
                        <Sparkles className="h-3.5 w-3.5 text-violet-300 animate-pulse" />
                      </div>
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="truncate font-medium">{task.filename}</span>
                      {task.status === 'done' && (
                        <CheckCircle2 className="animate-check-pop h-3.5 w-3.5 shrink-0 text-emerald-500" />
                      )}
                      {task.status === 'error' && (
                        <XCircle className="h-3.5 w-3.5 shrink-0 text-red-500" />
                      )}
                      {task.status === 'uploading' && (
                        <span className="shrink-0 font-mono text-[10px] text-blue-500">
                          {task.progress}%
                        </span>
                      )}
                      {task.status === 'processing' && (
                        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-violet-500" />
                      )}
                    </div>

                    {task.status === 'error' ? (
                      <p className="mt-0.5 truncate text-[11px] text-red-500 dark:text-red-400">
                        {task.error}
                      </p>
                    ) : (
                      <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
                        <div
                          className={`h-full rounded-full transition-all duration-300 ${
                            task.status === 'done'
                              ? 'bg-emerald-500'
                              : task.status === 'processing'
                                ? 'bg-gradient-to-r from-violet-500 to-fuchsia-500 shimmer-bar'
                                : 'bg-gradient-to-r from-sky-400 to-blue-600 shimmer-bar'
                          }`}
                          style={{ width: `${task.status === 'processing' ? 100 : task.progress}%` }}
                        />
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </>
  );
}
