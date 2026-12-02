import { useEffect, useState } from 'react';
import { ArrowLeft, FolderHeart, Plus, Share2, Trash2 } from 'lucide-react';
import { api, mediaFileUrl } from '../lib/api';
import { getCached, setCached, useDelayedLoading } from '../lib/cache';
import type { AlbumDetailResponse, AlbumWithCount, MediaItem } from '../types/api';
import { JustifiedGrid } from './JustifiedGrid';
import { Lightbox } from './Lightbox';
import { ShareSheet } from './ShareSheet';
import { Button, Modal, PageHeader, TextArea, TextField, useConfirm, useToast } from './ui';

interface Props {
  publicBaseUrl?: string | null;
  defaultStripGps?: boolean;
}

export function AlbumsView({ publicBaseUrl, defaultStripGps }: Props) {
  const confirm = useConfirm();
  const toast = useToast();
  const cachedAlbums = getCached<AlbumWithCount[]>('albums');
  const [albums, setAlbums] = useState<AlbumWithCount[]>(cachedAlbums ?? []);
  const [activeAlbum, setActiveAlbum] = useState<AlbumDetailResponse | null>(null);
  const [loading, setLoading] = useState(!cachedAlbums);
  const [hydrated, setHydrated] = useState(Boolean(cachedAlbums));
  const showSkeleton = useDelayedLoading(loading && !hydrated, 220);
  const [showCreate, setShowCreate] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [creating, setCreating] = useState(false);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [shareAlbum, setShareAlbum] = useState<AlbumWithCount | null>(null);

  async function refresh() {
    setLoading(true);
    try {
      const list = await api.listAlbums();
      setAlbums(list);
      setCached('albums', list);
    } finally {
      setLoading(false);
      setHydrated(true);
    }
  }

  useEffect(() => {
    refresh();
  }, []);

  async function openAlbum(id: string) {
    const detail = await api.getAlbumDetail(id);
    setActiveAlbum(detail);
  }

  async function handleCreate() {
    if (!title.trim()) return;
    setCreating(true);
    try {
      await api.createAlbum(title.trim(), description.trim() || undefined);
      setTitle('');
      setDescription('');
      setShowCreate(false);
      toast.success('Đã tạo album mới');
      refresh();
    } finally {
      setCreating(false);
    }
  }

  async function handleDeleteAlbum(album: AlbumWithCount | { id: string; title: string }) {
    const ok = await confirm({
      title: `Xóa album "${album.title}"?`,
      description: 'Chỉ xóa vỏ album; toàn bộ ảnh gốc trong dòng thời gian của bạn vẫn được giữ nguyên.',
      confirmLabel: 'Xóa album',
      variant: 'danger',
    });
    if (!ok) return;
    await api.deleteAlbum(album.id);
    setActiveAlbum(null);
    toast.info('Đã xóa album');
    refresh();
  }

  async function handleToggleFavorite(item: MediaItem) {
    const updated = await api.updateMedia(item.id, { is_favorite: !item.is_favorite });
    setActiveAlbum((prev) =>
      prev ? { ...prev, items: prev.items.map((m) => (m.id === updated.id ? updated : m)) } : null,
    );
  }

  if (activeAlbum) {
    return (
      <div className="animate-page-in h-full overflow-y-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-6">
        <PageHeader
          leading={
            <Button
              variant="secondary"
              size="icon"
              onClick={() => setActiveAlbum(null)}
              aria-label="Quay lại danh sách album"
            >
              <ArrowLeft className="h-4 w-4" />
            </Button>
          }
          title={activeAlbum.album.title}
          subtitle={`${activeAlbum.items.length} ảnh${activeAlbum.album.description ? ` · ${activeAlbum.album.description}` : ''}`}
          actions={
            <>
              <Button
                size="sm"
                leftIcon={<Share2 className="h-3.5 w-3.5" />}
                onClick={() =>
                  setShareAlbum({ ...activeAlbum.album, item_count: activeAlbum.items.length })
                }
              >
                Chia sẻ Album
              </Button>
              <Button
                variant="danger"
                size="icon"
                onClick={() => handleDeleteAlbum(activeAlbum.album)}
                aria-label="Xóa album"
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            </>
          }
        />

        {activeAlbum.items.length === 0 ? (
          <div className="mt-16 text-center text-sm text-zinc-500">
            Album này chưa có ảnh nào. Chọn ảnh từ Dòng thời gian rồi bấm "Album" trên thanh nổi.
          </div>
        ) : (
          <JustifiedGrid
            items={activeAlbum.items}
            groupByDay={false}
            onToggleFavorite={handleToggleFavorite}
            onOpenLightbox={(idx) => setLightboxIndex(idx)}
          />
        )}

        {lightboxIndex !== null && (
          <Lightbox
            items={activeAlbum.items}
            index={lightboxIndex}
            onChangeIndex={setLightboxIndex}
            onClose={() => setLightboxIndex(null)}
            publicBaseUrl={publicBaseUrl}
            defaultStripGps={defaultStripGps}
            onItemUpdated={(u) =>
              setActiveAlbum((prev) =>
                prev ? { ...prev, items: prev.items.map((m) => (m.id === u.id ? u : m)) } : null,
              )
            }
            onItemDeleted={(id) => {
              setActiveAlbum((prev) =>
                prev ? { ...prev, items: prev.items.filter((m) => m.id !== id) } : null,
              );
              setLightboxIndex(null);
            }}
          />
        )}

        {shareAlbum && (
          <ShareSheet
            targetType="album"
            albumId={shareAlbum.id}
            targetTitle={`Album: ${shareAlbum.title}`}
            publicBaseUrl={publicBaseUrl}
            defaultStripGps={defaultStripGps}
            onClose={() => setShareAlbum(null)}
          />
        )}
      </div>
    );
  }

  return (
    <div className="animate-page-in h-full overflow-y-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-6 select-none">
      <PageHeader
        title="Albums"
        subtitle="Tổ chức bộ sưu tập và chia sẻ dễ dàng với gia đình, bạn bè"
        actions={
          <Button size="sm" leftIcon={<Plus className="h-4 w-4" />} onClick={() => setShowCreate(true)}>
            Tạo Album
          </Button>
        }
      />

      {showSkeleton ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5 gap-4 sm:gap-5">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="aspect-square rounded-2xl bg-zinc-200 dark:bg-zinc-900 animate-pulse" />
          ))}
        </div>
      ) : hydrated && albums.length === 0 ? (
        <div className="mt-20 flex flex-col items-center text-center">
          <div className="flex h-16 w-16 items-center justify-center rounded-3xl bg-zinc-200/70 dark:bg-white/[0.05] text-zinc-400">
            <FolderHeart className="h-8 w-8" />
          </div>
          <h3 className="mt-4 text-base font-semibold">Chưa có Album nào</h3>
          <p className="mt-1 text-sm text-zinc-500">
            Tạo album mới để gom các chuyến du lịch, sự kiện gia đình hoặc bộ ảnh dự án.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-5">
          {albums.map((album, idx) => (
            <div
              key={album.id}
              style={{ animationDelay: `${Math.min(idx * 35, 250)}ms` }}
              onClick={() => openAlbum(album.id)}
              className="animate-tile-in group cursor-pointer"
            >
              <div className="relative pt-2">
                {/* Stacked photo layers behind album cover */}
                <div className="pointer-events-none absolute inset-x-3 top-0 h-6 rounded-2xl border border-zinc-300/60 dark:border-white/[0.06] bg-zinc-200/80 dark:bg-zinc-800/70 transition-transform duration-300 group-hover:-translate-y-1.5 group-hover:rotate-[-2deg]" />
                <div className="pointer-events-none absolute inset-x-1.5 top-1 h-6 rounded-2xl border border-zinc-300/70 dark:border-white/[0.08] bg-zinc-100 dark:bg-zinc-900/90 transition-transform duration-300 group-hover:-translate-y-0.5 group-hover:rotate-[1.5deg]" />

                <div className="relative aspect-square overflow-hidden rounded-2xl border border-zinc-200/90 dark:border-white/[0.1] bg-zinc-200 dark:bg-zinc-900 shadow-md transition-all duration-300 group-hover:-translate-y-1 group-hover:shadow-xl group-hover:shadow-black/30">
                  {album.cover_media_id ? (
                    <img
                      src={mediaFileUrl(album.cover_media_id, 'thumb_sm')}
                      alt={album.title}
                      className="h-full w-full object-cover transition duration-500 group-hover:scale-105"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-zinc-100 to-zinc-200 dark:from-zinc-800 dark:to-zinc-950 text-zinc-400 dark:text-zinc-500">
                      <FolderHeart className="h-10 w-10 opacity-60" />
                    </div>
                  )}
                  <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 via-black/20 to-transparent p-3">
                    <span className="inline-flex rounded-full bg-black/55 glass-panel px-2.5 py-0.5 text-[10px] font-semibold text-zinc-100">
                      {album.item_count} ảnh
                    </span>
                  </div>
                </div>
              </div>
              <div className="mt-2.5 px-1">
                <div className="truncate text-sm font-semibold group-hover:text-blue-500 transition-colors">
                  {album.title}
                </div>
                {album.description && (
                  <div className="truncate text-xs text-zinc-500">{album.description}</div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      <Modal
        open={showCreate}
        onClose={() => setShowCreate(false)}
        title="Tạo Album mới"
        maxWidthClass="max-w-sm"
      >
        <div className="space-y-3.5">
          <TextField
            autoFocus
            label="Tên album"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleCreate()}
            placeholder="VD: Đà Lạt 2026"
          />
          <TextArea
            rows={2}
            label="Mô tả ngắn (tùy chọn)"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Kỷ niệm chuyến đi..."
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setShowCreate(false)}>
              Hủy
            </Button>
            <Button loading={creating} onClick={handleCreate} disabled={!title.trim()}>
              Tạo Album
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
