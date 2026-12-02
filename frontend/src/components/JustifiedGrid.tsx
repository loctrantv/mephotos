import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Heart, Loader2, Play } from 'lucide-react';
import { mediaFileUrl } from '../lib/api';
import { dayKey, formatDayHeading, formatDuration, isVideoMedia, monthKey } from '../lib/format';
import { decodeThumbHash } from '../lib/thumbhash';
import type { MediaItem } from '../types/api';

interface JustifiedRow {
  items: {
    item: MediaItem;
    globalIndex: number;
    width: number;
    height: number;
  }[];
  height: number;
}

interface DayGroup {
  day: string;
  month: string;
  heading: string;
  count: number;
  rows: JustifiedRow[];
}

interface Props {
  items: MediaItem[];
  groupByDay?: boolean;
  density?: 'compact' | 'comfortable' | 'spacious';
  selectedIds?: Set<string>;
  onToggleSelect?: (id: string, shiftKey: boolean) => void;
  onToggleFavorite?: (item: MediaItem) => void;
  onOpenLightbox: (index: number) => void;
  getThumbUrl?: (item: MediaItem) => string;
  readOnly?: boolean;
}

function buildRows(
  entries: { item: MediaItem; globalIndex: number }[],
  containerWidth: number,
  targetRowHeight: number,
  gap: number,
): JustifiedRow[] {
  if (containerWidth <= 0 || entries.length === 0) return [];
  const rows: JustifiedRow[] = [];
  let current: { item: MediaItem; globalIndex: number; aspect: number }[] = [];
  let aspectSum = 0;

  for (const entry of entries) {
    const rawAspect =
      entry.item.width && entry.item.height && entry.item.height > 0
        ? entry.item.width / entry.item.height
        : 4 / 3;
    const aspect = Math.max(0.45, Math.min(2.6, rawAspect));

    current.push({ ...entry, aspect });
    aspectSum += aspect;

    const availableWidth = containerWidth - gap * (current.length - 1);
    const computedHeight = availableWidth / aspectSum;

    if (computedHeight <= targetRowHeight) {
      const rowHeight = Math.max(110, Math.min(targetRowHeight * 1.35, computedHeight));
      rows.push({
        height: rowHeight,
        items: current.map((c) => ({
          item: c.item,
          globalIndex: c.globalIndex,
          width: Math.max(60, c.aspect * rowHeight),
          height: rowHeight,
        })),
      });
      current = [];
      aspectSum = 0;
    }
  }

  if (current.length > 0) {
    const availableWidth = containerWidth - gap * (current.length - 1);
    const naturalWidth = aspectSum * targetRowHeight;
    const rowHeight =
      naturalWidth > availableWidth
        ? availableWidth / aspectSum
        : Math.min(targetRowHeight, 240);
    rows.push({
      height: rowHeight,
      items: current.map((c) => ({
        item: c.item,
        globalIndex: c.globalIndex,
        width: Math.max(60, c.aspect * rowHeight),
        height: rowHeight,
      })),
    });
  }

  return rows;
}

function PhotoTile({
  item,
  width,
  height,
  indexInGroup,
  thumbUrl,
  selected,
  selectionActive,
  readOnly,
  onSelect,
  onFavorite,
  onClick,
}: {
  item: MediaItem;
  width: number;
  height: number;
  indexInGroup: number;
  thumbUrl: string;
  selected: boolean;
  selectionActive: boolean;
  readOnly?: boolean;
  onSelect?: (shiftKey: boolean) => void;
  onFavorite?: () => void;
  onClick: () => void;
}) {
  const [loaded, setLoaded] = useState(false);
  const [heartPop, setHeartPop] = useState(false);
  const placeholder = useMemo(() => decodeThumbHash(item.thumbhash), [item.thumbhash]);

  const longPressTimerRef = useRef<number | null>(null);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const suppressNextClickRef = useRef(false);

  const clearLongPress = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  useEffect(() => clearLongPress, []);

  return (
    <div
      style={{
        width: `${width}px`,
        height: `${height}px`,
        animationDelay: `${Math.min(indexInGroup * 20, 260)}ms`,
      }}
      onTouchStart={(e) => {
        if (readOnly || !onSelect || e.touches.length !== 1) return;
        const t = e.touches[0];
        touchStartRef.current = { x: t.clientX, y: t.clientY };
        clearLongPress();
        longPressTimerRef.current = window.setTimeout(() => {
          suppressNextClickRef.current = true;
          if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
            try {
              navigator.vibrate(16);
            } catch {
              // ignore
            }
          }
          onSelect(false);
        }, 400);
      }}
      onTouchMove={(e) => {
        if (!touchStartRef.current || e.touches.length !== 1) return;
        const t = e.touches[0];
        const dx = Math.abs(t.clientX - touchStartRef.current.x);
        const dy = Math.abs(t.clientY - touchStartRef.current.y);
        if (dx > 10 || dy > 10) {
          clearLongPress();
        }
      }}
      onTouchEnd={clearLongPress}
      onTouchCancel={clearLongPress}
      onContextMenu={(e) => {
        if (!readOnly && onSelect && window.matchMedia('(pointer: coarse)').matches) {
          e.preventDefault();
        }
      }}
      onClick={(e) => {
        if (suppressNextClickRef.current) {
          suppressNextClickRef.current = false;
          e.preventDefault();
          return;
        }
        if (selectionActive && onSelect) {
          e.preventDefault();
          onSelect(e.shiftKey);
        } else {
          onClick();
        }
      }}
      className={`animate-tile-in group relative shrink-0 overflow-hidden bg-zinc-200 dark:bg-zinc-900 select-none cursor-pointer transition-all duration-200 ${
        selected ? 'rounded-2xl ring-2 ring-blue-500 scale-[0.94] shadow-lg shadow-blue-500/20' : 'rounded-[4px]'
      }`}
    >
      {/* Instant ThumbHash Blur Layer */}
      {placeholder && (
        <img
          src={placeholder}
          alt=""
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 h-full w-full object-cover scale-105"
        />
      )}

      {/* High-efficiency WebP Thumbnail */}
      <img
        src={thumbUrl}
        alt={item.title || item.original_filename}
        loading="lazy"
        decoding="async"
        onLoad={() => setLoaded(true)}
        className={`relative h-full w-full object-cover transition duration-500 ease-out group-hover:scale-[1.045] ${
          loaded ? 'opacity-100' : 'opacity-0'
        }`}
      />

      {/* Subtle hover vignette */}
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/40 via-transparent to-black/55 opacity-0 group-hover:opacity-100 transition-opacity duration-200" />

      {/* Top-left multi-select checkbox */}
      {!readOnly && onSelect && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onSelect(e.shiftKey);
          }}
          aria-label="Chọn ảnh"
          className={`absolute top-2 left-2 flex h-6 w-6 items-center justify-center rounded-full border transition-all duration-150 cursor-pointer ${
            selected
              ? 'border-blue-500 bg-blue-500 text-white opacity-100 scale-100 shadow-md'
              : selectionActive
                ? 'border-white/90 bg-black/40 text-transparent opacity-90'
                : 'border-white/85 bg-black/35 text-transparent opacity-0 group-hover:opacity-100 hover:bg-black/60 hover:scale-105'
          }`}
        >
          <Check className="h-3.5 w-3.5 stroke-[3]" />
        </button>
      )}

      {/* Top-right Favorite Heart with spring pop */}
      {!readOnly && onFavorite && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setHeartPop(true);
            setTimeout(() => setHeartPop(false), 360);
            onFavorite();
          }}
          aria-label="Yêu thích"
          className={`absolute top-2 right-2 flex h-7 w-7 items-center justify-center rounded-full transition cursor-pointer ${
            item.is_favorite
              ? 'text-rose-500 opacity-100 drop-shadow-md'
              : 'text-white/90 opacity-0 group-hover:opacity-100 hover:scale-110'
          } ${heartPop ? 'animate-heart-pop' : ''}`}
        >
          <Heart className={`h-4 w-4 ${item.is_favorite ? 'fill-rose-500' : ''}`} />
        </button>
      )}

      {/* Bottom hover caption (title or camera EXIF) */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 translate-y-1 px-2.5 py-2 opacity-0 group-hover:translate-y-0 group-hover:opacity-100 transition-all duration-200">
        <div className="truncate text-[11px] font-medium text-white drop-shadow">
          {item.title || item.camera_model || item.original_filename}
        </div>
      </div>

      {/* Video Duration & Play Badge */}
      {isVideoMedia(item) && (
        <div className="pointer-events-none absolute bottom-2 right-2 inline-flex items-center gap-1 rounded-full bg-black/70 glass-panel px-2 py-0.5 text-[10px] font-semibold text-white shadow">
          <Play className="h-2.5 w-2.5 fill-white" />
          {item.duration_ms ? formatDuration(item.duration_ms) : 'Video'}
        </div>
      )}

      {/* Processing indicator */}
      {(item.status === 'pending' || item.status === 'processing') && (
        <div className="shimmer-bar absolute bottom-2 left-2 inline-flex items-center gap-1 rounded-full border border-violet-400/30 bg-black/70 glass-panel px-2.5 py-0.5 text-[10px] font-medium text-violet-200">
          <Loader2 className="h-2.5 w-2.5 animate-spin text-violet-400" />
          Đang xử lý
        </div>
      )}
    </div>
  );
}

export function JustifiedGrid({
  items,
  groupByDay = true,
  density = 'compact',
  selectedIds,
  onToggleSelect,
  onToggleFavorite,
  onOpenLightbox,
  getThumbUrl,
  readOnly = false,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setWidth(Math.floor(entry.contentRect.width));
      }
    });
    ro.observe(el);
    setWidth(Math.floor(el.clientWidth));
    return () => ro.disconnect();
  }, []);

  const isMobileWidth = width > 0 && width < 640;
  const gap = isMobileWidth ? (density === 'compact' ? 3 : 4) : density === 'spacious' ? 6 : 4;
  const targetHeight = isMobileWidth
    ? density === 'compact'
      ? 118
      : density === 'spacious'
        ? 210
        : 168
    : width < 1024
      ? density === 'compact'
        ? 155
        : density === 'spacious'
          ? 245
          : 195
      : density === 'compact'
        ? 172
        : density === 'spacious'
          ? 285
          : 225;

  const groups = useMemo<DayGroup[]>(() => {
    if (!width || items.length === 0) return [];
    if (!groupByDay) {
      const entries = items.map((item, globalIndex) => ({ item, globalIndex }));
      return [
        {
          day: 'all',
          month: '',
          heading: '',
          count: items.length,
          rows: buildRows(entries, width, targetHeight, gap),
        },
      ];
    }

    const map = new Map<string, { item: MediaItem; globalIndex: number }[]>();
    items.forEach((item, globalIndex) => {
      const key = dayKey(item.taken_at);
      const list = map.get(key);
      if (list) list.push({ item, globalIndex });
      else map.set(key, [{ item, globalIndex }]);
    });

    const result: DayGroup[] = [];
    for (const [day, entries] of map.entries()) {
      const first = entries[0].item;
      result.push({
        day,
        month: monthKey(first.taken_at),
        heading: formatDayHeading(first.taken_at),
        count: entries.length,
        rows: buildRows(entries, width, targetHeight, gap),
      });
    }
    return result;
  }, [items, width, targetHeight, groupByDay]);

  const selectionActive = (selectedIds?.size ?? 0) > 0;

  return (
    <div ref={containerRef} className="w-full">
      {groups.map((group) => (
        <section
          key={group.day}
          data-month={group.month || undefined}
          className="mb-6"
        >
          {groupByDay && group.heading && (
            <div className="sticky top-0 z-10 -mx-1 mb-2.5 flex items-baseline gap-3 bg-zinc-50/90 dark:bg-zinc-950/88 glass-panel px-1 py-2.5">
              <h2 className="font-display text-lg font-semibold text-zinc-900 dark:text-zinc-100">
                {group.heading}
              </h2>
              <span className="text-xs font-medium text-zinc-500">{group.count} ảnh</span>
            </div>
          )}

          <div className="flex flex-col" style={{ gap: `${gap}px` }}>
            {group.rows.map((row, rowIdx) => (
              <div key={rowIdx} className="flex" style={{ gap: `${gap}px` }}>
                {row.items.map(({ item, globalIndex, width: w, height: h }, colIdx) => (
                  <PhotoTile
                    key={item.id}
                    item={item}
                    width={w}
                    height={h}
                    indexInGroup={rowIdx * 4 + colIdx}
                    thumbUrl={getThumbUrl ? getThumbUrl(item) : mediaFileUrl(item.id, 'thumb_sm')}
                    selected={selectedIds?.has(item.id) ?? false}
                    selectionActive={selectionActive}
                    readOnly={readOnly}
                    onSelect={
                      onToggleSelect ? (shift) => onToggleSelect(item.id, shift) : undefined
                    }
                    onFavorite={onToggleFavorite ? () => onToggleFavorite(item) : undefined}
                    onClick={() => onOpenLightbox(globalIndex)}
                  />
                ))}
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
