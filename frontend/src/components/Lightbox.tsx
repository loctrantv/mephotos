import { useEffect, useRef, useState } from 'react';
import {
  Archive,
  Calendar,
  Camera,
  ChevronLeft,
  ChevronRight,
  Download,
  FolderHeart,
  FolderPlus,
  Heart,
  Info,
  MapPin,
  Plus,
  RotateCcw,
  Share2,
  Tag as TagIcon,
  Trash2,
  Users,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { api, faceCropUrl, mediaFileUrl } from '../lib/api';
import { formatDateTime, formatDuration, isVideoMedia } from '../lib/format';
import type { AlbumWithCount, MediaFaceView, MediaItem, Tag } from '../types/api';
import { ShareSheet } from './ShareSheet';
import { Button, SelectMenu, TextArea, TextField, useConfirm, useToast } from './ui';

interface Props {
  items: MediaItem[];
  index: number;
  onChangeIndex: (newIndex: number) => void;
  onClose: () => void;
  onItemUpdated?: (item: MediaItem) => void;
  onItemDeleted?: (id: string) => void;
  onNavigateToPerson?: (personId: string) => void;
  isTrash?: boolean;
  readOnly?: boolean;
  publicBaseUrl?: string | null;
  defaultStripGps?: boolean;
  allowDownloadOriginal?: boolean;
  allowDownloadResized?: boolean;
  showCameraExif?: boolean;
  getPreviewUrl?: (item: MediaItem) => string;
  getThumbUrl?: (item: MediaItem) => string;
  getDownloadUrl?: (item: MediaItem, variant: 'original' | 'preview') => string;
}

export function Lightbox({
  items,
  index,
  onChangeIndex,
  onClose,
  onItemUpdated,
  onItemDeleted,
  onNavigateToPerson,
  isTrash = false,
  readOnly = false,
  publicBaseUrl,
  defaultStripGps = true,
  allowDownloadOriginal = true,
  allowDownloadResized = true,
  showCameraExif = true,
  getPreviewUrl,
  getThumbUrl,
  getDownloadUrl,
}: Props) {
  const confirm = useConfirm();
  const toast = useToast();
  const item = items[index];
  const [showInfo, setShowInfo] = useState(false);
  const [showShare, setShowShare] = useState(false);
  const [hudVisible, setHudVisible] = useState(true);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [dragOffset, setDragOffset] = useState({ x: 0, y: 0 });
  const [isGesturing, setIsGesturing] = useState(false);

  const draggingRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(
    null,
  );
  const touchRef = useRef<{
    mode: 'none' | 'pan' | 'swipe-x' | 'swipe-y' | 'pinch';
    startX: number;
    startY: number;
    startTime: number;
    origPanX: number;
    origPanY: number;
    pinchStartDist: number;
    pinchStartZoom: number;
    moved: boolean;
  }>({
    mode: 'none',
    startX: 0,
    startY: 0,
    startTime: 0,
    origPanX: 0,
    origPanY: 0,
    pinchStartDist: 0,
    pinchStartZoom: 1,
    moved: false,
  });
  const lastTapTimeRef = useRef<number>(0);
  const singleTapTimerRef = useRef<number | null>(null);

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [tags, setTags] = useState<Tag[]>([]);
  const [faces, setFaces] = useState<MediaFaceView[]>([]);
  const [newTag, setNewTag] = useState('');
  const [albums, setAlbums] = useState<AlbumWithCount[]>([]);
  const [selectedAlbumId, setSelectedAlbumId] = useState('');

  useEffect(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setDragOffset({ x: 0, y: 0 });
    setIsGesturing(false);
    setSelectedAlbumId('');
    if (!item) return;
    setTitle(item.title || '');
    setDescription(item.description || '');

    if (!readOnly) {
      api
        .getMediaDetail(item.id)
        .then((d) => {
          setTags(d.tags);
          setFaces(d.faces || []);
        })
        .catch(() => {
          setTags([]);
          setFaces([]);
        });
    }
  }, [item?.id, readOnly]);

  useEffect(() => {
    if (showInfo && !readOnly && albums.length === 0) {
      api
        .listAlbums()
        .then(setAlbums)
        .catch(() => {});
    }
  }, [showInfo, readOnly, albums.length]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        showShare
      ) {
        return;
      }
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowLeft' && index > 0) onChangeIndex(index - 1);
      else if (e.key === 'ArrowRight' && index < items.length - 1) onChangeIndex(index + 1);
      else if (e.key.toLowerCase() === 'i') setShowInfo((s) => !s);
      else if (e.key.toLowerCase() === 'f' && !readOnly && item) handleToggleFavorite();
      else if (e.key === '+' || e.key === '=') setZoom((z) => Math.min(3.5, z + 0.5));
      else if (e.key === '-') {
        setZoom((z) => {
          const next = Math.max(1, z - 0.5);
          if (next === 1) setPan({ x: 0, y: 0 });
          return next;
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  if (!item) return null;

  const isVideo = isVideoMedia(item);
  const previewSrc = getPreviewUrl ? getPreviewUrl(item) : mediaFileUrl(item.id, 'preview');
  const videoStreamSrc = getDownloadUrl
    ? getDownloadUrl(item, 'original')
    : mediaFileUrl(item.id, 'original', false);
  const downloadOriginalHref = getDownloadUrl
    ? getDownloadUrl(item, 'original')
    : mediaFileUrl(item.id, 'original', true);
  const downloadResizedHref = getDownloadUrl
    ? getDownloadUrl(item, 'preview')
    : mediaFileUrl(item.id, 'preview', true);

  async function handleToggleFavorite() {
    if (readOnly) return;
    const updated = await api.updateMedia(item.id, { is_favorite: !item.is_favorite });
    onItemUpdated?.(updated);
    toast.info(updated.is_favorite ? 'Đã thêm vào Yêu thích' : 'Đã bỏ Yêu thích');
  }

  async function handleToggleArchive() {
    if (readOnly) return;
    const updated = await api.updateMedia(item.id, { is_archived: !item.is_archived });
    onItemUpdated?.(updated);
    toast.info(updated.is_archived ? 'Đã chuyển vào Lưu trữ' : 'Đã đưa lại vào Dòng thời gian');
  }

  async function handleSaveMeta() {
    if (readOnly) return;
    const cleanTitle = title.trim();
    const cleanDesc = description.trim();
    if (cleanTitle === (item.title || '') && cleanDesc === (item.description || '')) return;
    const updated = await api.updateMedia(item.id, {
      title: cleanTitle,
      description: cleanDesc,
    });
    onItemUpdated?.(updated);
    toast.success('Đã lưu thông tin ảnh');
  }

  async function handleDelete() {
    if (readOnly) return;
    if (isTrash) {
      const ok = await confirm({
        title: 'Xóa vĩnh viễn ảnh này?',
        description: 'File vật lý sẽ bị xóa khỏi ổ đĩa nếu không còn bản sao nào khác. Hành động này không thể hoàn tác.',
        confirmLabel: 'Xóa vĩnh viễn',
        variant: 'danger',
      });
      if (!ok) return;
    }
    await api.deleteMedia(item.id, isTrash);
    onItemDeleted?.(item.id);
    toast.info(isTrash ? 'Đã xóa vĩnh viễn ảnh' : 'Đã chuyển ảnh vào Thùng rác');
  }

  async function handleRestore() {
    if (readOnly) return;
    await api.restoreMedia(item.id);
    onItemDeleted?.(item.id);
    toast.success('Đã khôi phục ảnh về Dòng thời gian');
  }

  async function handleAddTag() {
    const clean = newTag.trim();
    if (!clean) return;
    const tag = await api.addTagToMedia(item.id, clean);
    setTags((prev) => (prev.some((t) => t.id === tag.id) ? prev : [...prev, tag]));
    setNewTag('');
    toast.success(`Đã gắn thẻ #${tag.name}`);
  }

  async function handleRemoveTag(tagId: number) {
    await api.removeTagFromMedia(item.id, tagId);
    setTags((prev) => prev.filter((t) => t.id !== tagId));
  }

  async function handleAddToAlbum(albumId: string) {
    if (!albumId) return;
    setSelectedAlbumId(albumId);
    await api.addItemsToAlbum(albumId, [item.id]);
    const album = albums.find((a) => a.id === albumId);
    toast.success(`Đã thêm vào album "${album?.title || 'Album'}"`);
    setSelectedAlbumId('');
  }

  function toggleZoom() {
    if (zoom > 1) {
      setZoom(1);
      setPan({ x: 0, y: 0 });
    } else {
      setZoom(2.2);
    }
  }

  const exifPills = [
    item.focal_length ? `${Math.round(item.focal_length)}mm` : null,
    item.aperture ? `f/${item.aperture}` : null,
    item.shutter_speed ? `${item.shutter_speed}s` : null,
    item.iso ? `ISO ${item.iso}` : null,
  ].filter(Boolean) as string[];

  const stripStart = Math.max(0, index - 8);
  const stripEnd = Math.min(items.length, index + 9);

  const dismissProgress = dragOffset.y > 0 ? Math.min(1, dragOffset.y / 320) : 0;
  const dismissScale = dragOffset.y > 0 ? Math.max(0.76, 1 - dismissProgress * 0.24) : 1;
  const backdropAlpha = Math.max(0.25, 1 - dismissProgress * 0.72);

  function handleTouchStart(e: React.TouchEvent<HTMLDivElement>) {
    if (isVideo) return;
    if (e.touches.length === 2) {
      const dist = Math.hypot(
        e.touches[0].clientX - e.touches[1].clientX,
        e.touches[0].clientY - e.touches[1].clientY,
      );
      touchRef.current = {
        ...touchRef.current,
        mode: 'pinch',
        pinchStartDist: Math.max(1, dist),
        pinchStartZoom: zoom,
        moved: true,
      };
      setIsGesturing(true);
      return;
    }

    if (e.touches.length === 1) {
      const t = e.touches[0];
      touchRef.current = {
        mode: zoom > 1 ? 'pan' : 'none',
        startX: t.clientX,
        startY: t.clientY,
        startTime: Date.now(),
        origPanX: pan.x,
        origPanY: pan.y,
        pinchStartDist: 0,
        pinchStartZoom: zoom,
        moved: false,
      };
      if (zoom > 1) setIsGesturing(true);
    }
  }

  function handleTouchMove(e: React.TouchEvent<HTMLDivElement>) {
    if (isVideo) return;
    const state = touchRef.current;

    if (state.mode === 'pinch' && e.touches.length === 2) {
      const dist = Math.hypot(
        e.touches[0].clientX - e.touches[1].clientX,
        e.touches[0].clientY - e.touches[1].clientY,
      );
      const nextZoom = Math.max(1, Math.min(4, state.pinchStartZoom * (dist / state.pinchStartDist)));
      setZoom(nextZoom);
      if (nextZoom <= 1.02) setPan({ x: 0, y: 0 });
      return;
    }

    if (e.touches.length !== 1) return;
    const t = e.touches[0];
    const dx = t.clientX - state.startX;
    const dy = t.clientY - state.startY;

    if (state.mode === 'pan') {
      if (Math.abs(dx) > 4 || Math.abs(dy) > 4) state.moved = true;
      setPan({ x: state.origPanX + dx, y: state.origPanY + dy });
      return;
    }

    if (state.mode === 'none') {
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
      state.moved = true;
      state.mode = Math.abs(dx) >= Math.abs(dy) ? 'swipe-x' : 'swipe-y';
      setIsGesturing(true);
    }

    if (state.mode === 'swipe-x') {
      // Rubber-band resistance at edges
      const atLeftEdge = index === 0 && dx > 0;
      const atRightEdge = index === items.length - 1 && dx < 0;
      const damped = atLeftEdge || atRightEdge ? dx * 0.28 : dx;
      setDragOffset({ x: damped, y: 0 });
    } else if (state.mode === 'swipe-y') {
      // Allow downward drag freely, mild resistance upward (for info sheet)
      const damped = dy < 0 ? dy * 0.35 : dy;
      setDragOffset({ x: 0, y: damped });
    }
  }

  function handleTouchEnd() {
    if (isVideo) return;
    const state = touchRef.current;
    const elapsed = Math.max(1, Date.now() - state.startTime);

    if (state.mode === 'swipe-x') {
      const velocity = Math.abs(dragOffset.x) / elapsed;
      if ((dragOffset.x < -60 || (dragOffset.x < -30 && velocity > 0.35)) && index < items.length - 1) {
        onChangeIndex(index + 1);
      } else if ((dragOffset.x > 60 || (dragOffset.x > 30 && velocity > 0.35)) && index > 0) {
        onChangeIndex(index - 1);
      }
      setDragOffset({ x: 0, y: 0 });
    } else if (state.mode === 'swipe-y') {
      if (dragOffset.y > 105) {
        onClose();
        return;
      } else if (dragOffset.y < -48) {
        setShowInfo(true);
      }
      setDragOffset({ x: 0, y: 0 });
    } else if (!state.moved && state.mode !== 'pinch') {
      const now = Date.now();
      if (now - lastTapTimeRef.current < 260) {
        if (singleTapTimerRef.current !== null) {
          window.clearTimeout(singleTapTimerRef.current);
          singleTapTimerRef.current = null;
        }
        lastTapTimeRef.current = 0;
        toggleZoom();
      } else {
        lastTapTimeRef.current = now;
        singleTapTimerRef.current = window.setTimeout(() => {
          setHudVisible((v) => !v);
          singleTapTimerRef.current = null;
        }, 260);
      }
    }

    if (zoom <= 1.03) {
      setZoom(1);
      setPan({ x: 0, y: 0 });
    }
    setIsGesturing(false);
    touchRef.current.mode = 'none';
  }

  return (
    <div
      style={{ backgroundColor: `rgba(0, 0, 0, ${backdropAlpha})` }}
      className="fixed inset-0 z-50 flex text-zinc-100 select-none transition-colors duration-150"
    >
      {/* Main Canvas */}
      <div className="relative flex flex-1 flex-col overflow-hidden">
        {/* Top Floating Controls */}
        <div
          className={`pointer-events-none absolute inset-x-0 top-0 z-20 flex items-center justify-between bg-gradient-to-b from-black/85 via-black/45 to-transparent px-3 sm:px-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-4 transition-opacity duration-200 ${
            hudVisible ? 'opacity-100' : 'opacity-0'
          }`}
        >
          <div className={`${hudVisible ? 'pointer-events-auto' : 'pointer-events-none'} flex items-center gap-2 min-w-0`}>
            <button
              type="button"
              onClick={onClose}
              className="flex h-10 w-10 sm:h-9 sm:w-9 items-center justify-center rounded-full bg-white/12 text-white hover:bg-white/20 active:scale-95 transition cursor-pointer"
              aria-label="Đóng"
            >
              <X className="h-5 w-5" />
            </button>
            <div className="min-w-0 ml-0.5">
              <div className="truncate text-sm font-medium text-white max-w-[160px] sm:max-w-xs">
                {item.title || item.original_filename}
              </div>
              <div className="text-[11px] text-zinc-300 sm:text-zinc-400">
                {index + 1} / {items.length}
              </div>
            </div>
          </div>

          {/* Mobile compact top-right buttons */}
          <div className={`${hudVisible ? 'pointer-events-auto' : 'pointer-events-none'} flex md:hidden items-center gap-1.5`}>
            {!readOnly && !isTrash && (
              <button
                type="button"
                onClick={handleToggleArchive}
                className="flex h-10 w-10 items-center justify-center rounded-full bg-white/12 text-white active:scale-95 transition"
                aria-label="Lưu trữ"
              >
                <Archive className="h-4.5 w-4.5" />
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowInfo((s) => !s)}
              className={`flex h-10 w-10 items-center justify-center rounded-full active:scale-95 transition ${
                showInfo ? 'bg-blue-600 text-white' : 'bg-white/12 text-white'
              }`}
              aria-label="Thông tin ảnh"
            >
              <Info className="h-4.5 w-4.5" />
            </button>
          </div>

          {/* Desktop full top-right toolbar */}
          <div className={`${hudVisible ? 'pointer-events-auto' : 'pointer-events-none'} hidden md:flex items-center gap-1.5`}>
            {!isVideo && (
              <button
                type="button"
                onClick={toggleZoom}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20 active:scale-95 transition cursor-pointer"
                aria-label="Phóng to / Thu nhỏ"
              >
                {zoom > 1 ? <ZoomOut className="h-4 w-4" /> : <ZoomIn className="h-4 w-4" />}
              </button>
            )}

            {!readOnly && (
              <>
                <button
                  type="button"
                  onClick={handleToggleFavorite}
                  className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20 active:scale-95 transition cursor-pointer"
                  aria-label="Yêu thích"
                >
                  <Heart
                    className={`h-4 w-4 ${item.is_favorite ? 'fill-rose-500 text-rose-500' : ''}`}
                  />
                </button>
                <button
                  type="button"
                  onClick={() => setShowShare(true)}
                  className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20 active:scale-95 transition cursor-pointer"
                  aria-label="Chia sẻ"
                >
                  <Share2 className="h-4 w-4" />
                </button>
              </>
            )}

            {(allowDownloadOriginal || allowDownloadResized) && (
              <a
                href={allowDownloadOriginal ? downloadOriginalHref : downloadResizedHref}
                download
                className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20 active:scale-95 transition"
                aria-label="Tải xuống"
              >
                <Download className="h-4 w-4" />
              </a>
            )}

            {!readOnly && isTrash && (
              <button
                type="button"
                onClick={handleRestore}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30 active:scale-95 transition cursor-pointer"
                aria-label="Khôi phục"
              >
                <RotateCcw className="h-4 w-4" />
              </button>
            )}

            {!readOnly && !isTrash && (
              <button
                type="button"
                onClick={handleToggleArchive}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20 active:scale-95 transition cursor-pointer"
                aria-label="Lưu trữ"
              >
                <Archive className="h-4 w-4" />
              </button>
            )}

            {!readOnly && (
              <button
                type="button"
                onClick={handleDelete}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white hover:bg-red-500/30 hover:text-red-300 active:scale-95 transition cursor-pointer"
                aria-label="Xóa"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            )}

            <button
              type="button"
              onClick={() => setShowInfo((s) => !s)}
              className={`flex h-9 w-9 items-center justify-center rounded-full active:scale-95 transition cursor-pointer ${
                showInfo
                  ? 'bg-blue-600 text-white'
                  : 'bg-white/10 text-white hover:bg-white/20'
              }`}
              aria-label="Thông tin ảnh"
            >
              <Info className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Interactive Image / Video Stage (touch-none on images for smooth swipe/pinch) */}
        <div
          className={`relative flex-1 flex items-center justify-center overflow-hidden ${
            isVideo ? '' : 'touch-none'
          } ${zoom > 1 ? 'cursor-grab active:cursor-grabbing' : 'cursor-zoom-in'}`}
          onDoubleClick={!isVideo ? toggleZoom : undefined}
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
          onTouchCancel={handleTouchEnd}
          onWheel={(e) => {
            if (e.ctrlKey || zoom > 1) {
              e.preventDefault();
              const delta = e.deltaY < 0 ? 0.25 : -0.25;
              setZoom((z) => {
                const next = Math.max(1, Math.min(3.5, z + delta));
                if (next === 1) setPan({ x: 0, y: 0 });
                return next;
              });
            }
          }}
          onMouseDown={(e) => {
            if (zoom <= 1) return;
            draggingRef.current = {
              startX: e.clientX,
              startY: e.clientY,
              origX: pan.x,
              origY: pan.y,
            };
          }}
          onMouseMove={(e) => {
            if (!draggingRef.current) return;
            setPan({
              x: draggingRef.current.origX + (e.clientX - draggingRef.current.startX),
              y: draggingRef.current.origY + (e.clientY - draggingRef.current.startY),
            });
          }}
          onMouseUp={() => {
            draggingRef.current = null;
          }}
          onMouseLeave={() => {
            draggingRef.current = null;
          }}
        >
          {isVideo ? (
            <video
              key={item.id}
              src={videoStreamSrc}
              poster={previewSrc}
              controls
              autoPlay
              playsInline
              className="animate-lightbox-in max-h-[calc(100dvh-150px)] md:max-h-[calc(100dvh-110px)] max-w-full rounded-xl bg-black shadow-2xl"
            />
          ) : (
            <img
              key={item.id}
              src={previewSrc}
              alt={item.title || item.original_filename}
              draggable={false}
              style={{
                transform: `translate3d(${pan.x + dragOffset.x}px, ${pan.y + dragOffset.y}px, 0) scale(${zoom * dismissScale})`,
              }}
              className={`max-h-[calc(100dvh-135px)] md:max-h-[calc(100dvh-110px)] max-w-full object-contain ${
                isGesturing ? 'transition-none' : 'transition-transform duration-200 ease-out'
              }`}
            />
          )}

          {!isVideo && zoom > 1 && (
            <div className="pointer-events-none absolute bottom-20 md:bottom-5 left-1/2 -translate-x-1/2 rounded-full border border-white/15 bg-black/70 glass-panel px-3 py-1 text-xs font-mono font-medium text-white">
              {Math.round(zoom * 100)}%
            </div>
          )}

          {/* Desktop prev/next chevrons (mobile uses horizontal swipe) */}
          {index > 0 && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onChangeIndex(index - 1);
              }}
              className="hidden md:flex absolute left-3 top-1/2 -translate-y-1/2 h-11 w-11 items-center justify-center rounded-full bg-black/55 glass-panel text-white hover:bg-black/80 active:scale-95 transition cursor-pointer"
              aria-label="Ảnh trước"
            >
              <ChevronLeft className="h-6 w-6" />
            </button>
          )}
          {index < items.length - 1 && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onChangeIndex(index + 1);
              }}
              className="hidden md:flex absolute right-3 top-1/2 -translate-y-1/2 h-11 w-11 items-center justify-center rounded-full bg-black/55 glass-panel text-white hover:bg-black/80 active:scale-95 transition cursor-pointer"
              aria-label="Ảnh tiếp theo"
            >
              <ChevronRight className="h-6 w-6" />
            </button>
          )}
        </div>

        {/* Mobile Thumb-Friendly Bottom Action Bar */}
        <div
          className={`flex md:hidden items-center justify-around bg-gradient-to-t from-black/95 via-black/75 to-transparent px-2 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] transition-opacity duration-200 ${
            hudVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'
          }`}
        >
          {!readOnly && (
            <button
              type="button"
              onClick={() => setShowShare(true)}
              className="flex flex-col items-center gap-1 rounded-2xl px-3 py-1.5 text-[11px] font-medium text-white/90 active:scale-90 transition"
            >
              <Share2 className="h-5 w-5" />
              <span>Chia sẻ</span>
            </button>
          )}

          {!readOnly && !isTrash && (
            <button
              type="button"
              onClick={handleToggleFavorite}
              className="flex flex-col items-center gap-1 rounded-2xl px-3 py-1.5 text-[11px] font-medium text-white/90 active:scale-90 transition"
            >
              <Heart
                className={`h-5 w-5 ${item.is_favorite ? 'fill-rose-500 text-rose-500' : ''}`}
              />
              <span>Thích</span>
            </button>
          )}

          {!readOnly && isTrash && (
            <button
              type="button"
              onClick={handleRestore}
              className="flex flex-col items-center gap-1 rounded-2xl px-3 py-1.5 text-[11px] font-medium text-emerald-300 active:scale-90 transition"
            >
              <RotateCcw className="h-5 w-5" />
              <span>Khôi phục</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowInfo(true)}
            className={`flex flex-col items-center gap-1 rounded-2xl px-3 py-1.5 text-[11px] font-medium active:scale-90 transition ${
              showInfo ? 'text-blue-400' : 'text-white/90'
            }`}
          >
            <Info className="h-5 w-5" />
            <span>Thông tin</span>
          </button>

          {(allowDownloadOriginal || allowDownloadResized) && (
            <a
              href={allowDownloadOriginal ? downloadOriginalHref : downloadResizedHref}
              download
              className="flex flex-col items-center gap-1 rounded-2xl px-3 py-1.5 text-[11px] font-medium text-white/90 active:scale-90 transition"
            >
              <Download className="h-5 w-5" />
              <span>Tải về</span>
            </a>
          )}

          {!readOnly && (
            <button
              type="button"
              onClick={handleDelete}
              className="flex flex-col items-center gap-1 rounded-2xl px-3 py-1.5 text-[11px] font-medium text-rose-300 active:scale-90 transition"
            >
              <Trash2 className="h-5 w-5" />
              <span>Xóa</span>
            </button>
          )}
        </div>

        {/* Desktop Bottom Filmstrip */}
        {items.length > 1 && (
          <div className="hidden md:flex z-20 items-center justify-center gap-1.5 bg-gradient-to-t from-black/90 to-transparent px-4 py-2.5 overflow-x-auto">
            {items.slice(stripStart, stripEnd).map((stripItem, offset) => {
              const realIdx = stripStart + offset;
              const isCurrent = realIdx === index;
              const thumbSrc = getThumbUrl
                ? getThumbUrl(stripItem)
                : mediaFileUrl(stripItem.id, 'thumb_sm');
              return (
                <button
                  key={stripItem.id}
                  type="button"
                  onClick={() => onChangeIndex(realIdx)}
                  className={`h-11 w-11 shrink-0 overflow-hidden rounded-lg transition cursor-pointer ${
                    isCurrent
                      ? 'ring-2 ring-white scale-105 opacity-100'
                      : 'opacity-45 hover:opacity-85'
                  }`}
                >
                  <img src={thumbSrc} alt="" className="h-full w-full object-cover" />
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Mobile backdrop overlay when Info Bottom Sheet is open */}
      {showInfo && (
        <div
          onClick={() => setShowInfo(false)}
          className="fixed inset-0 z-30 bg-black/55 md:hidden"
        />
      )}

      {/* Responsive Info Panel: Bottom Sheet on mobile, Side Drawer on desktop */}
      {showInfo && (
        <aside className="animate-sheet-up md:animate-drawer-in fixed inset-x-0 bottom-0 z-40 max-h-[82dvh] rounded-t-[1.75rem] border-t border-white/15 bg-zinc-950/97 px-5 pt-3 pb-[max(1.5rem,env(safe-area-inset-bottom))] shadow-2xl md:static md:z-auto md:max-h-none md:w-96 md:shrink-0 md:rounded-none md:border-t-0 md:border-l md:border-white/10 md:p-5 overflow-y-auto space-y-5">
          {/* Mobile grabber pill */}
          <div className="mx-auto h-1.5 w-10 rounded-full bg-white/25 md:hidden" />

          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-white">Thông tin ảnh</h3>
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setShowInfo(false)}
              aria-label="Đóng bảng thông tin"
            >
              <X className="h-4 w-4" />
            </Button>
          </div>

          {!readOnly ? (
            <div className="space-y-2.5">
              <TextField
                surface="dark"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                onBlur={handleSaveMeta}
                placeholder={item.original_filename}
              />
              <TextArea
                surface="dark"
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                onBlur={handleSaveMeta}
                placeholder="Thêm ghi chú / mô tả cho bức ảnh..."
              />
            </div>
          ) : (
            <div>
              <div className="text-sm font-semibold text-white">
                {item.title || item.original_filename}
              </div>
              {item.description && (
                <p className="mt-1 text-xs text-zinc-400">{item.description}</p>
              )}
            </div>
          )}

          <div className="flex items-start gap-3 rounded-2xl border border-white/[0.07] bg-zinc-900/60 p-3.5">
            <Calendar className="h-4 w-4 mt-0.5 text-blue-400 shrink-0" />
            <div className="text-xs">
              <div className="font-medium text-zinc-100">{formatDateTime(item.taken_at)}</div>
              <div className="mt-0.5 text-zinc-400">
                {item.width && item.height ? `${item.width} × ${item.height} px` : 'Đang xử lý'}
                {item.duration_ms ? ` · ${formatDuration(item.duration_ms)}` : ''} ·{' '}
                <span className="truncate">{item.original_filename}</span>
              </div>
            </div>
          </div>

          {showCameraExif && (item.camera_model || item.camera_make || exifPills.length > 0) && (
            <div className="rounded-2xl border border-white/[0.07] bg-zinc-900/60 p-3.5 space-y-2.5">
              <div className="flex items-start gap-3">
                <Camera className="h-4 w-4 mt-0.5 text-violet-400 shrink-0" />
                <div className="text-xs">
                  <div className="font-medium text-white">
                    {[item.camera_make, item.camera_model].filter(Boolean).join(' ') || 'Camera EXIF'}
                  </div>
                  {item.lens_model && <div className="mt-0.5 text-zinc-400">{item.lens_model}</div>}
                </div>
              </div>
              {exifPills.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {exifPills.map((p) => (
                    <span
                      key={p}
                      className="rounded-lg border border-white/10 bg-zinc-950 px-2.5 py-1 text-[11px] font-mono text-zinc-200"
                    >
                      {p}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          {item.latitude != null && item.longitude != null && (
            <div className="flex items-center justify-between rounded-2xl border border-white/[0.07] bg-zinc-900/60 p-3.5 text-xs">
              <div className="flex items-center gap-2.5 min-w-0">
                <MapPin className="h-4 w-4 text-emerald-400 shrink-0" />
                <div className="min-w-0">
                  <div className="font-medium text-white truncate">
                    {item.location_name || 'Tọa độ GPS'}
                  </div>
                  <div className="font-mono text-[11px] text-zinc-400">
                    {item.latitude.toFixed(5)}, {item.longitude.toFixed(5)}
                  </div>
                </div>
              </div>
              <a
                href={`https://www.google.com/maps?q=${item.latitude},${item.longitude}`}
                target="_blank"
                rel="noreferrer"
                className="shrink-0 rounded-lg bg-white/10 px-2.5 py-1 text-[11px] font-medium text-blue-300 hover:bg-white/15"
              >
                Google Maps
              </a>
            </div>
          )}

          {/* Recognized Faces in this photo */}
          {!readOnly && faces.length > 0 && (
            <div className="space-y-2.5">
              <div className="flex items-center gap-1.5 text-xs font-medium text-zinc-400">
                <Users className="h-3.5 w-3.5" /> Mọi người trong ảnh ({faces.length})
              </div>
              <div className="flex flex-wrap gap-2">
                {faces.map((face) => (
                  <button
                    key={face.id}
                    type="button"
                    onClick={() => face.person_id && onNavigateToPerson?.(face.person_id)}
                    className="flex items-center gap-2 rounded-full border border-white/10 bg-zinc-900/80 py-1 pl-1 pr-3 text-xs text-zinc-200 hover:border-blue-500/60 hover:text-white transition cursor-pointer"
                  >
                    <img
                      src={faceCropUrl(face.id)}
                      alt=""
                      className="h-7 w-7 rounded-full object-cover"
                    />
                    <span className="max-w-[120px] truncate font-medium">
                      {face.person_name || 'Chưa đặt tên'}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {!readOnly && (
            <div className="space-y-2.5">
              <div className="flex items-center gap-1.5 text-xs font-medium text-zinc-400">
                <TagIcon className="h-3.5 w-3.5" /> Thẻ phân loại (Tags)
              </div>
              <div className="flex flex-wrap gap-1.5">
                {tags.map((t) => (
                  <span
                    key={t.id}
                    className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-white/[0.06] px-2.5 py-1 text-xs text-zinc-200"
                  >
                    #{t.name}
                    <button
                      type="button"
                      onClick={() => handleRemoveTag(t.id)}
                      className="text-zinc-400 hover:text-white cursor-pointer"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
              </div>
              <div className="flex gap-1.5">
                <TextField
                  surface="dark"
                  value={newTag}
                  onChange={(e) => setNewTag(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleAddTag()}
                  placeholder="Thêm tag (VD: du-lich)..."
                />
                <Button variant="secondary" size="icon" className="h-10 w-10 shrink-0" onClick={handleAddTag}>
                  <Plus className="h-4 w-4" />
                </Button>
              </div>
            </div>
          )}

          {!readOnly && albums.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-medium text-zinc-400">
                <FolderPlus className="h-3.5 w-3.5" /> Thêm vào Album
              </div>
              <SelectMenu
                surface="dark"
                value={selectedAlbumId}
                placeholder="Chọn album để thêm ảnh..."
                onChange={handleAddToAlbum}
                options={albums.map((a) => ({
                  value: a.id,
                  label: a.title,
                  description: `${a.item_count} ảnh`,
                  icon: <FolderHeart className="h-3.5 w-3.5 text-blue-400" />,
                }))}
              />
            </div>
          )}
        </aside>
      )}

      {showShare && (
        <ShareSheet
          targetType="media"
          mediaId={item.id}
          targetTitle={item.title || item.original_filename}
          publicBaseUrl={publicBaseUrl}
          defaultStripGps={defaultStripGps}
          onClose={() => setShowShare(false)}
        />
      )}
    </div>
  );
}
