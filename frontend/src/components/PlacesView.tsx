import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { ArrowLeft, Grid2x2, Map as MapIcon, MapPin } from 'lucide-react';
import { api, mediaFileUrl } from '../lib/api';
import { getCached, setCached, useDelayedLoading } from '../lib/cache';
import type { MapPoint, MediaItem, PlaceGroup } from '../types/api';
import { JustifiedGrid } from './JustifiedGrid';
import { Lightbox } from './Lightbox';
import { Button, SegmentedControl } from './ui';

interface Props {
  dark: boolean;
  publicBaseUrl?: string | null;
  defaultStripGps?: boolean;
  onNavigateToPerson?: (personId: string) => void;
}

export function PlacesView({ publicBaseUrl, defaultStripGps, onNavigateToPerson }: Props) {
  const [viewMode, setViewMode] = useState<'places' | 'map'>('places');
  const [mapStyle, setMapStyle] = useState<'m' | 'y'>('m');
  const cachedPlaces = getCached<PlaceGroup[]>('places');
  const cachedPoints = getCached<MapPoint[]>('mapPoints');
  const [places, setPlaces] = useState<PlaceGroup[]>(cachedPlaces ?? []);
  const [points, setPoints] = useState<MapPoint[]>(cachedPoints ?? []);
  const [loading, setLoading] = useState(!cachedPlaces);
  const [hydrated, setHydrated] = useState(Boolean(cachedPlaces));
  const showSkeleton = useDelayedLoading(loading && !hydrated, 220);

  // Selected place drill-down
  const [activePlace, setActivePlace] = useState<string | null>(null);
  const [placeItems, setPlaceItems] = useState<MediaItem[]>([]);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);

  // Map-triggered single photo lightbox
  const [mapPreviewItems, setMapPreviewItems] = useState<MediaItem[] | null>(null);

  const mapElRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);

  useEffect(() => {
    setLoading(true);
    Promise.all([api.listPlaces(), api.listMapPoints()])
      .then(([pl, pts]) => {
        setPlaces(pl);
        setPoints(pts);
        setCached('places', pl);
        setCached('mapPoints', pts);
      })
      .finally(() => {
        setLoading(false);
        setHydrated(true);
      });
  }, []);

  async function openPlace(locationName: string) {
    setActivePlace(locationName);
    const res = await api.search(locationName, 'location');
    setPlaceItems(res.hits.map((h) => h.media));
  }

  // Initialize / update Leaflet map when switching to map tab
  useEffect(() => {
    if (viewMode !== 'map' || !mapElRef.current) return;

    if (mapInstanceRef.current) {
      mapInstanceRef.current.remove();
      mapInstanceRef.current = null;
    }

    const defaultCenter: [number, number] =
      points.length > 0 ? [points[0].latitude, points[0].longitude] : [16.047, 108.206];
    const map = L.map(mapElRef.current, {
      center: defaultCenter,
      zoom: points.length > 0 ? 6 : 5,
      zoomControl: true,
    });

    const tileUrl = `https://mt{s}.google.com/vt/lyrs=${mapStyle}&hl=vi&x={x}&y={y}&z={z}`;

    L.tileLayer(tileUrl, {
      subdomains: ['0', '1', '2', '3'],
      attribution: '&copy; Google Maps',
      maxZoom: 20,
    }).addTo(map);

    const bounds: [number, number][] = [];
    for (const pt of points) {
      bounds.push([pt.latitude, pt.longitude]);
      const thumb = mediaFileUrl(pt.id, 'thumb_sm');
      const icon = L.divIcon({
        className: 'mephotos-map-pin',
        html: `<div style="width:44px;height:44px;border-radius:14px;overflow:hidden;border:2.5px solid #3b82f6;box-shadow:0 6px 18px rgba(0,0,0,0.45);background:#18181b;"><img src="${thumb}" style="width:100%;height:100%;object-fit:cover;" /></div>`,
        iconSize: [44, 44],
        iconAnchor: [22, 22],
      });

      const marker = L.marker([pt.latitude, pt.longitude], { icon }).addTo(map);
      marker.on('click', async () => {
        try {
          const detail = await api.getMediaDetail(pt.id);
          setMapPreviewItems([detail.media]);
        } catch {
          // ignore
        }
      });
    }

    if (bounds.length > 1) {
      map.fitBounds(bounds, { padding: [50, 50], maxZoom: 13 });
    }

    mapInstanceRef.current = map;
    return () => {
      map.remove();
      mapInstanceRef.current = null;
    };
  }, [viewMode, points, mapStyle]);

  if (activePlace) {
    return (
      <div className="animate-page-in h-full overflow-y-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-6">
        <div className="mb-5 flex items-center gap-3 select-none">
          <Button variant="secondary" size="icon" onClick={() => setActivePlace(null)}>
            <ArrowLeft className="h-4 w-4" />
          </Button>
          <div>
            <h1 className="font-display text-2xl sm:text-3xl font-semibold">{activePlace}</h1>
            <p className="text-sm text-zinc-500">{placeItems.length} ảnh chụp tại đây</p>
          </div>
        </div>

        <JustifiedGrid items={placeItems} onOpenLightbox={(i) => setLightboxIndex(i)} />

        {lightboxIndex !== null && (
          <Lightbox
            items={placeItems}
            index={lightboxIndex}
            onChangeIndex={setLightboxIndex}
            onClose={() => setLightboxIndex(null)}
            publicBaseUrl={publicBaseUrl}
            defaultStripGps={defaultStripGps}
            onNavigateToPerson={(pid) => {
              setLightboxIndex(null);
              onNavigateToPerson?.(pid);
            }}
          />
        )}
      </div>
    );
  }

  return (
    <div className="animate-page-in flex h-full flex-col overflow-hidden">
      <div className="flex flex-wrap items-end justify-between gap-3 px-4 sm:px-6 lg:px-8 py-5 sm:py-6 select-none">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold">Địa điểm &amp; Bản đồ</h1>
          <p className="mt-0.5 text-sm text-zinc-500 dark:text-zinc-400">
            Xem lại hành trình của bạn theo thành phố và trên bản đồ
          </p>
        </div>

        <div className="w-full sm:w-60">
          <SegmentedControl
            value={viewMode}
            onChange={setViewMode}
            options={[
              { value: 'places', label: 'Địa điểm', icon: <Grid2x2 className="h-3.5 w-3.5" /> },
              { value: 'map', label: 'Bản đồ', icon: <MapIcon className="h-3.5 w-3.5" /> },
            ]}
          />
        </div>
      </div>

      {viewMode === 'map' ? (
        <div className="relative flex-1 px-3 sm:px-6 pb-4 sm:pb-5">
          <div
            ref={mapElRef}
            className="h-full w-full overflow-hidden rounded-2xl sm:rounded-3xl border border-zinc-200 dark:border-white/10 shadow-xl"
          />
          <div className="absolute top-3 right-5 sm:right-8 z-[400] w-44 sm:w-48 shadow-xl">
            <SegmentedControl
              value={mapStyle}
              onChange={setMapStyle}
              options={[
                { value: 'm', label: 'Đường phố' },
                { value: 'y', label: 'Vệ tinh' },
              ]}
            />
          </div>
          {points.length === 0 && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center px-6">
              <div className="rounded-2xl border border-zinc-200 dark:border-white/10 bg-white/92 dark:bg-zinc-900/90 glass-panel px-5 py-3 text-center text-sm text-zinc-700 dark:text-zinc-200 shadow-2xl">
                Chưa có ảnh nào chứa thông tin vị trí GPS
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto px-4 sm:px-6 pb-6">
          {showSkeleton ? (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-5">
              {[1, 2, 3, 4].map((i) => (
                <div
                  key={i}
                  className="aspect-[4/3] rounded-2xl bg-zinc-200 dark:bg-zinc-900 animate-pulse"
                />
              ))}
            </div>
          ) : hydrated && places.length === 0 ? (
            <div className="mt-16 flex flex-col items-center text-center px-4 select-none">
              <div className="flex h-20 w-20 items-center justify-center rounded-3xl bg-zinc-200/70 dark:bg-white/[0.05] text-zinc-400">
                <MapPin className="h-9 w-9" />
              </div>
              <h3 className="font-display mt-5 text-xl font-semibold">Chưa có địa điểm nào</h3>
              <p className="mt-1.5 max-w-md text-sm text-zinc-500">
                Các ảnh và video có thông tin vị trí sẽ tự động được gom nhóm theo thành phố tại đây.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-5">
              {places.map((place, idx) => (
                <div
                  key={place.location_name}
                  style={{ animationDelay: `${Math.min(idx * 35, 240)}ms` }}
                  onClick={() => openPlace(place.location_name)}
                  className="animate-tile-in group relative aspect-[4/3] overflow-hidden rounded-3xl border border-zinc-200/80 dark:border-white/[0.08] bg-zinc-900 shadow-md hover:-translate-y-1 hover:shadow-xl transition-all duration-300 cursor-pointer"
                >
                  <img
                    src={mediaFileUrl(place.cover_media_id, 'thumb_sm')}
                    alt={place.location_name}
                    className="h-full w-full object-cover transition duration-500 group-hover:scale-105"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/25 to-transparent" />
                  <div className="absolute inset-x-0 bottom-0 p-4 text-white">
                    <div className="flex items-center gap-1.5 text-xs text-blue-300 font-medium">
                      <MapPin className="h-3.5 w-3.5" />
                      {place.media_count} ảnh
                    </div>
                    <div className="font-display mt-0.5 truncate text-lg font-semibold">
                      {place.city || place.location_name}
                    </div>
                    {place.country && (
                      <div className="truncate text-xs text-zinc-300">{place.country}</div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {mapPreviewItems && (
        <Lightbox
          items={mapPreviewItems}
          index={0}
          onChangeIndex={() => {}}
          onClose={() => setMapPreviewItems(null)}
          publicBaseUrl={publicBaseUrl}
          defaultStripGps={defaultStripGps}
          onNavigateToPerson={(pid) => {
            setMapPreviewItems(null);
            onNavigateToPerson?.(pid);
          }}
        />
      )}
    </div>
  );
}
