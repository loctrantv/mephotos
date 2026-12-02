import { useEffect, useState } from 'react';
import { Aperture, Camera, Tag as TagIcon, X } from 'lucide-react';
import { api } from '../lib/api';
import type { MediaFilters, MediaItem, TagWithCount } from '../types/api';
import { JustifiedGrid } from './JustifiedGrid';
import { Lightbox } from './Lightbox';
import { PageHeader } from './ui';

interface Props {
  publicBaseUrl?: string | null;
  defaultStripGps?: boolean;
}

export function ExploreView({ publicBaseUrl, defaultStripGps }: Props) {
  const [filters, setFilters] = useState<MediaFilters>({ cameras: [], lenses: [] });
  const [tags, setTags] = useState<TagWithCount[]>([]);
  const [selectedCamera, setSelectedCamera] = useState<string | undefined>();
  const [selectedLens, setSelectedLens] = useState<string | undefined>();
  const [selectedTag, setSelectedTag] = useState<string | undefined>();
  const [items, setItems] = useState<MediaItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);

  useEffect(() => {
    Promise.all([api.getFilters(), api.listTags()]).then(([f, t]) => {
      setFilters(f);
      setTags(t);
    });
  }, []);

  useEffect(() => {
    if (!selectedCamera && !selectedLens && !selectedTag) {
      setItems([]);
      return;
    }
    setLoading(true);
    api
      .getTimeline({
        limit: 100,
        camera: selectedCamera,
        lens: selectedLens,
        tag: selectedTag,
      })
      .then((res) => setItems(res.items))
      .finally(() => setLoading(false));
  }, [selectedCamera, selectedLens, selectedTag]);

  const hasFilter = Boolean(selectedCamera || selectedLens || selectedTag);

  return (
    <div className="animate-page-in h-full overflow-y-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-6 space-y-6">
      <PageHeader
        title="Thiết bị & Thẻ"
        subtitle="Lọc nhanh ảnh theo máy ảnh, ống kính và thẻ phân loại"
        className="mb-0"
      />

      {/* Active filter pills */}
      {hasFilter && (
        <div className="flex flex-wrap items-center gap-2">
          {selectedCamera && (
            <button
              type="button"
              onClick={() => setSelectedCamera(undefined)}
              className="inline-flex items-center gap-1.5 rounded-full bg-blue-600 px-3 py-1 text-xs font-medium text-white cursor-pointer"
            >
              <Camera className="h-3.5 w-3.5" /> {selectedCamera} <X className="h-3 w-3" />
            </button>
          )}
          {selectedLens && (
            <button
              type="button"
              onClick={() => setSelectedLens(undefined)}
              className="inline-flex items-center gap-1.5 rounded-full bg-violet-600 px-3 py-1 text-xs font-medium text-white cursor-pointer"
            >
              <Aperture className="h-3.5 w-3.5" /> {selectedLens} <X className="h-3 w-3" />
            </button>
          )}
          {selectedTag && (
            <button
              type="button"
              onClick={() => setSelectedTag(undefined)}
              className="inline-flex items-center gap-1.5 rounded-full bg-emerald-600 px-3 py-1 text-xs font-medium text-white cursor-pointer"
            >
              <TagIcon className="h-3.5 w-3.5" /> #{selectedTag} <X className="h-3 w-3" />
            </button>
          )}
        </div>
      )}

      {/* Filter chips */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="rounded-3xl border border-zinc-200/80 dark:border-white/[0.08] bg-white dark:bg-zinc-900/65 p-5 shadow-sm">
          <div className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-zinc-500">
            <Camera className="h-3.5 w-3.5 text-blue-500" /> Máy ảnh
          </div>
          {filters.cameras.length === 0 ? (
            <p className="text-xs text-zinc-500">Chưa có thông tin máy ảnh.</p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {filters.cameras.map((c) => (
                <button
                  key={c.name}
                  type="button"
                  onClick={() => setSelectedCamera(selectedCamera === c.name ? undefined : c.name)}
                  className={`rounded-xl border px-2.5 py-1.5 text-xs font-medium transition cursor-pointer ${
                    selectedCamera === c.name
                      ? 'border-blue-500 bg-blue-500/15 text-blue-500'
                      : 'border-zinc-200 dark:border-white/10 hover:bg-zinc-100 dark:hover:bg-white/10'
                  }`}
                >
                  {c.name} <span className="opacity-60">({c.count})</span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-3xl border border-zinc-200/80 dark:border-white/[0.08] bg-white dark:bg-zinc-900/65 p-5 shadow-sm">
          <div className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-zinc-500">
            <Aperture className="h-3.5 w-3.5 text-violet-500" /> Ống kính
          </div>
          {filters.lenses.length === 0 ? (
            <p className="text-xs text-zinc-500">Chưa có thông tin ống kính.</p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {filters.lenses.map((l) => (
                <button
                  key={l.name}
                  type="button"
                  onClick={() => setSelectedLens(selectedLens === l.name ? undefined : l.name)}
                  className={`rounded-xl border px-2.5 py-1.5 text-xs font-medium transition cursor-pointer ${
                    selectedLens === l.name
                      ? 'border-violet-500 bg-violet-500/15 text-violet-400'
                      : 'border-zinc-200 dark:border-white/10 hover:bg-zinc-100 dark:hover:bg-white/10'
                  }`}
                >
                  {l.name} <span className="opacity-60">({l.count})</span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-3xl border border-zinc-200/80 dark:border-white/[0.08] bg-white dark:bg-zinc-900/65 p-5 shadow-sm">
          <div className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-zinc-500">
            <TagIcon className="h-3.5 w-3.5 text-emerald-500" /> Thẻ phân loại
          </div>
          {tags.length === 0 ? (
            <p className="text-xs text-zinc-500">
              Chưa có thẻ nào. Mở 1 bức ảnh và gắn thẻ trong bảng Thông tin (I).
            </p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {tags.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setSelectedTag(selectedTag === t.name ? undefined : t.name)}
                  className={`rounded-xl border px-2.5 py-1.5 text-xs font-medium transition cursor-pointer ${
                    selectedTag === t.name
                      ? 'border-emerald-500 bg-emerald-500/15 text-emerald-400'
                      : 'border-zinc-200 dark:border-white/10 hover:bg-zinc-100 dark:hover:bg-white/10'
                  }`}
                >
                  #{t.name} <span className="opacity-60">({t.media_count})</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Filtered Results */}
      {hasFilter && (
        <div>
          <h2 className="mb-3 text-sm font-semibold">
            {loading ? 'Đang lọc ảnh...' : `Tìm thấy ${items.length} ảnh phù hợp`}
          </h2>
          <JustifiedGrid items={items} onOpenLightbox={(i) => setLightboxIndex(i)} />
        </div>
      )}

      {lightboxIndex !== null && (
        <Lightbox
          items={items}
          index={lightboxIndex}
          onChangeIndex={setLightboxIndex}
          onClose={() => setLightboxIndex(null)}
          publicBaseUrl={publicBaseUrl}
          defaultStripGps={defaultStripGps}
          onItemUpdated={(u) => setItems((prev) => prev.map((m) => (m.id === u.id ? u : m)))}
          onItemDeleted={(id) => {
            setItems((prev) => prev.filter((m) => m.id !== id));
            setLightboxIndex(null);
          }}
        />
      )}
    </div>
  );
}
