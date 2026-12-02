import { useEffect, useState, type FormEvent } from 'react';
import { MapPin, Search, Sparkles, Tag, Users, X } from 'lucide-react';
import { api } from '../lib/api';
import type { MediaItem, SearchResponse } from '../types/api';
import { JustifiedGrid } from './JustifiedGrid';
import { Lightbox } from './Lightbox';
import { Button, SegmentedControl, TextField } from './ui';

interface Props {
  initialQuery?: string;
  initialMode?: 'all' | 'semantic' | 'location' | 'metadata';
  publicBaseUrl?: string | null;
  defaultStripGps?: boolean;
  onNavigateToPerson?: (personId: string) => void;
}

const SUGGESTIONS = [
  'hoàng hôn bãi biển',
  'chân dung',
  'đồ ăn',
  'thú cưng',
  'cảnh đêm thành phố',
  'núi rừng thiên nhiên',
  'Đà Lạt',
  'Hà Nội',
];

export function SearchView({
  initialQuery = '',
  initialMode = 'all',
  publicBaseUrl,
  defaultStripGps,
  onNavigateToPerson,
}: Props) {
  const [query, setQuery] = useState(initialQuery);
  const [mode, setMode] = useState<'all' | 'semantic' | 'location' | 'metadata'>(initialMode);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<SearchResponse | null>(null);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);

  async function runSearch(q: string, m: 'all' | 'semantic' | 'location' | 'metadata') {
    const clean = q.trim();
    if (!clean) {
      setResult(null);
      return;
    }
    setLoading(true);
    try {
      const res = await api.search(clean, m);
      setResult(res);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (initialQuery) {
      setQuery(initialQuery);
      setMode(initialMode);
      runSearch(initialQuery, initialMode);
    }
  }, [initialQuery, initialMode]);

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    runSearch(query, mode);
  }

  const items: MediaItem[] = result?.hits.map((h) => h.media) ?? [];

  return (
    <div className="animate-page-in h-full overflow-y-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-6 space-y-6">
      <div className="max-w-3xl select-none">
        <h1 className="font-display text-2xl sm:text-3xl font-semibold">Tìm kiếm thông minh</h1>
        <p className="mt-0.5 text-sm text-zinc-500 dark:text-zinc-400">
          Tìm theo nội dung trong ảnh, địa điểm, tên người hoặc thẻ phân loại
        </p>

        <form
          onSubmit={handleSubmit}
          className="sticky top-0 z-10 -mx-4 mt-4 flex gap-2 bg-zinc-50/92 dark:bg-zinc-950/92 glass-panel px-4 py-2 sm:static sm:mx-0 sm:mt-5 sm:gap-2.5 sm:bg-transparent sm:p-0 sm:backdrop-blur-none"
        >
          <TextField
            autoFocus={typeof window !== 'undefined' && window.innerWidth >= 768}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            leftIcon={<Search className="h-4 w-4 text-blue-500" />}
            rightSlot={
              query ? (
                <button
                  type="button"
                  onClick={() => {
                    setQuery('');
                    setResult(null);
                  }}
                  className="rounded-lg p-1 text-zinc-400 hover:text-zinc-200 cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              ) : null
            }
            placeholder="VD: bãi biển hoàng hôn, con mèo, Đà Lạt..."
          />
          <Button
            type="submit"
            loading={loading}
            className="cta-sheen h-11 shrink-0 px-4 sm:px-5"
            leftIcon={<Sparkles className="h-4 w-4" />}
          >
            Tìm
          </Button>
        </form>

        <div className="mt-2 sm:mt-3 max-w-xl">
          <SegmentedControl
            value={mode}
            onChange={(nextMode) => {
              setMode(nextMode);
              if (query.trim()) runSearch(query, nextMode);
            }}
            options={[
              { value: 'all', label: 'Tất cả', icon: <Sparkles className="h-3.5 w-3.5" /> },
              { value: 'semantic', label: 'Nội dung', icon: <Search className="h-3.5 w-3.5" /> },
              { value: 'location', label: 'Vị trí', icon: <MapPin className="h-3.5 w-3.5" /> },
              { value: 'metadata', label: 'Người', icon: <Users className="h-3.5 w-3.5" /> },
            ]}
          />
        </div>

        {/* Quick suggestion chips (horizontal swipe on mobile, wrap on desktop) */}
        {!result && (
          <div className="mt-5">
            <div className="mb-2 text-xs font-medium text-zinc-500">Gợi ý tìm kiếm nhanh</div>
            <div className="flex sm:flex-wrap gap-2 overflow-x-auto no-scrollbar -mx-4 px-4 sm:mx-0 sm:px-0 pb-1">
              {SUGGESTIONS.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => {
                    setQuery(s);
                    runSearch(s, mode);
                  }}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-zinc-200 dark:border-white/[0.1] bg-white dark:bg-white/[0.04] px-3.5 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-300 hover:border-blue-500/50 hover:text-blue-500 active:scale-95 transition cursor-pointer"
                >
                  <Tag className="h-3 w-3 opacity-60" /> {s}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Results */}
      {result && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 select-none">
            <div className="flex items-center gap-2.5">
              <h2 className="font-display text-lg font-semibold">
                {items.length > 0
                  ? `Tìm thấy ${items.length} ảnh cho "${result.query}"`
                  : `Không tìm thấy ảnh phù hợp cho "${result.query}"`}
              </h2>
              {result.semantic_used && (
                <span className="inline-flex items-center gap-1 rounded-full bg-violet-500/15 px-2.5 py-0.5 text-xs font-medium text-violet-400">
                  <Sparkles className="h-3 w-3" /> Gợi ý AI
                </span>
              )}
            </div>
          </div>

          {items.length > 0 ? (
            <JustifiedGrid
              items={items}
              groupByDay={false}
              onOpenLightbox={(idx) => setLightboxIndex(idx)}
            />
          ) : (
            <div className="rounded-3xl border border-zinc-200/80 dark:border-white/[0.07] bg-white/60 dark:bg-zinc-900/40 p-10 text-center text-sm text-zinc-500">
              Thử từ khóa mô tả khác, hoặc vào <strong>Cài đặt</strong> để quét phân tích lại các ảnh cũ.
            </div>
          )}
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
          onNavigateToPerson={(pid) => {
            setLightboxIndex(null);
            onNavigateToPerson?.(pid);
          }}
          onItemUpdated={(u) =>
            setResult((prev) =>
              prev
                ? {
                    ...prev,
                    hits: prev.hits.map((h) => (h.media.id === u.id ? { ...h, media: u } : h)),
                  }
                : null,
            )
          }
          onItemDeleted={(id) => {
            setResult((prev) =>
              prev ? { ...prev, hits: prev.hits.filter((h) => h.media.id !== id) } : null,
            );
            setLightboxIndex(null);
          }}
        />
      )}
    </div>
  );
}
