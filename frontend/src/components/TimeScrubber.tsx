import { useRef, useState } from 'react';
import { formatMonthLabel } from '../lib/format';
import type { TimeBucket } from '../types/api';

interface Props {
  buckets: TimeBucket[];
  onSelectMonth: (yearMonth: string) => void;
}

export function TimeScrubber({ buckets, onSelectMonth }: Props) {
  const [hovered, setHovered] = useState<TimeBucket | null>(null);

  // Mobile edge-scrubber state
  const railRef = useRef<HTMLDivElement>(null);
  const [draggingIdx, setDraggingIdx] = useState<number | null>(null);
  const lastFiredMonthRef = useRef<string | null>(null);

  if (buckets.length < 2) return null;

  const visibleBuckets = buckets.slice(0, 36);
  const seenYears = new Set<string>();

  const handleMobilePointer = (clientY: number) => {
    const rail = railRef.current;
    if (!rail || visibleBuckets.length === 0) return;
    const rect = rail.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientY - rect.top) / Math.max(1, rect.height)));
    const idx = Math.min(
      visibleBuckets.length - 1,
      Math.round(ratio * (visibleBuckets.length - 1)),
    );
    setDraggingIdx(idx);
    const target = visibleBuckets[idx];
    if (target && lastFiredMonthRef.current !== target.year_month) {
      lastFiredMonthRef.current = target.year_month;
      onSelectMonth(target.year_month);
    }
  };

  const activeMobileBucket = draggingIdx !== null ? visibleBuckets[draggingIdx] : null;
  const thumbPct =
    draggingIdx !== null && visibleBuckets.length > 1
      ? (draggingIdx / (visibleBuckets.length - 1)) * 100
      : 8;

  return (
    <>
      {/* Desktop Hover Scrubber */}
      <div className="hidden sm:flex fixed right-2 top-1/2 -translate-y-1/2 z-20 flex-col items-end gap-0.5 py-2 px-1 select-none">
        {hovered && (
          <div className="pointer-events-none absolute right-12 top-1/2 -translate-y-1/2 whitespace-nowrap rounded-full border border-zinc-200 dark:border-white/10 bg-white/95 dark:bg-zinc-900/90 glass-panel px-3.5 py-1.5 text-xs font-medium text-zinc-900 dark:text-white shadow-xl">
            {formatMonthLabel(hovered.year_month)} · {hovered.count} ảnh
          </div>
        )}

        {visibleBuckets.map((bucket) => {
          const year = bucket.year_month.slice(0, 4);
          const showYear = !seenYears.has(year);
          if (showYear) seenYears.add(year);

          return (
            <button
              key={bucket.year_month}
              type="button"
              onMouseEnter={() => setHovered(bucket)}
              onMouseLeave={() => setHovered(null)}
              onClick={() => onSelectMonth(bucket.year_month)}
              className="group flex items-center gap-1.5 py-0.5 cursor-pointer"
              title={`${formatMonthLabel(bucket.year_month)} (${bucket.count})`}
            >
              {showYear && (
                <span className="text-[10px] font-semibold text-zinc-500 group-hover:text-blue-400 transition">
                  {year}
                </span>
              )}
              <span
                className={`block rounded-full transition-all ${
                  showYear
                    ? 'h-1.5 w-3 bg-zinc-400 dark:bg-zinc-600 group-hover:w-5 group-hover:bg-blue-500'
                    : 'h-1 w-1.5 bg-zinc-300 dark:bg-zinc-700 group-hover:w-4 group-hover:bg-blue-400'
                }`}
              />
            </button>
          );
        })}
      </div>

      {/* Mobile Draggable Edge Scrubber */}
      <div
        ref={railRef}
        onTouchStart={(e) => {
          if (e.touches.length !== 1) return;
          handleMobilePointer(e.touches[0].clientY);
        }}
        onTouchMove={(e) => {
          if (e.touches.length !== 1) return;
          handleMobilePointer(e.touches[0].clientY);
        }}
        onTouchEnd={() => {
          setDraggingIdx(null);
          lastFiredMonthRef.current = null;
        }}
        onTouchCancel={() => {
          setDraggingIdx(null);
          lastFiredMonthRef.current = null;
        }}
        aria-label="Kéo nhanh theo tháng"
        className="flex sm:hidden fixed right-0 top-24 bottom-24 z-20 w-7 touch-none select-none items-center justify-end pr-1"
      >
        {/* Subtle vertical track */}
        <div
          className={`h-full w-1 rounded-full transition-opacity duration-200 ${
            draggingIdx !== null ? 'bg-blue-500/25 opacity-100' : 'bg-zinc-400/25 opacity-60'
          }`}
        />

        {/* Draggable thumb handle */}
        <div
          style={{ top: `${thumbPct}%` }}
          className={`pointer-events-none absolute right-0.5 -translate-y-1/2 flex h-9 w-2.5 items-center justify-center rounded-full shadow-md transition-all duration-100 ${
            draggingIdx !== null
              ? 'w-3.5 bg-blue-600 shadow-blue-600/40'
              : 'bg-zinc-400/75 dark:bg-zinc-600/80'
          }`}
        />

        {/* Floating Month/Year Pill while dragging */}
        {activeMobileBucket && (
          <div
            style={{ top: `${thumbPct}%` }}
            className="pointer-events-none absolute right-9 -translate-y-1/2 whitespace-nowrap rounded-full border border-zinc-200 dark:border-white/15 bg-white/95 dark:bg-zinc-900/95 glass-panel px-3.5 py-1.5 text-xs font-semibold text-zinc-900 dark:text-white shadow-2xl"
          >
            {formatMonthLabel(activeMobileBucket.year_month)} · {activeMobileBucket.count} ảnh
          </div>
        )}
      </div>
    </>
  );
}
