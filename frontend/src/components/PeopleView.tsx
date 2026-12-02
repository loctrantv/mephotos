import { useEffect, useState } from 'react';
import { ArrowLeft, Check, EyeOff, GitMerge, Pencil, Users, X } from 'lucide-react';
import { api, faceCropUrl } from '../lib/api';
import { getCached, setCached, useDelayedLoading } from '../lib/cache';
import type { MediaItem, PersonDetailResponse, PersonSummary } from '../types/api';
import { JustifiedGrid } from './JustifiedGrid';
import { Lightbox } from './Lightbox';
import { Button, TextField, useConfirm, useToast } from './ui';

interface Props {
  initialPersonId?: string | null;
  onClearInitialPerson?: () => void;
  publicBaseUrl?: string | null;
  defaultStripGps?: boolean;
}

export function PeopleView({
  initialPersonId,
  onClearInitialPerson,
  publicBaseUrl,
  defaultStripGps,
}: Props) {
  const confirm = useConfirm();
  const toast = useToast();
  const cachedPeople = getCached<PersonSummary[]>('people');
  const [people, setPeople] = useState<PersonSummary[]>(cachedPeople ?? []);
  const [active, setActive] = useState<PersonDetailResponse | null>(null);
  const [loading, setLoading] = useState(!cachedPeople);
  const [hydrated, setHydrated] = useState(Boolean(cachedPeople));
  const showSkeleton = useDelayedLoading(loading && !hydrated, 220);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);

  // Rename state
  const [editingName, setEditingName] = useState(false);
  const [nameInput, setNameInput] = useState('');

  // Merge mode
  const [mergeMode, setMergeMode] = useState(false);
  const [mergeIds, setMergeIds] = useState<string[]>([]);

  async function refresh() {
    setLoading(true);
    try {
      const list = await api.listPeople();
      setPeople(list);
      setCached('people', list);
    } finally {
      setLoading(false);
      setHydrated(true);
    }
  }

  useEffect(() => {
    refresh();
  }, []);

  useEffect(() => {
    if (initialPersonId) {
      openPerson(initialPersonId);
      onClearInitialPerson?.();
    }
  }, [initialPersonId]);

  async function openPerson(id: string) {
    const detail = await api.getPersonDetail(id);
    setActive(detail);
    setNameInput(detail.person.name || '');
    setEditingName(false);
  }

  async function saveName() {
    if (!active) return;
    const clean = nameInput.trim();
    if (!clean) return;
    const updated = await api.updatePerson(active.person.id, { name: clean });
    setActive((prev) => (prev ? { ...prev, person: updated } : null));
    setEditingName(false);
    toast.success(`Đã đặt tên "${clean}"`);
    refresh();
  }

  async function hidePerson(person: PersonSummary) {
    const ok = await confirm({
      title: `Ẩn "${person.name || 'Người này'}" khỏi danh sách?`,
      description: 'Ảnh gốc trong thư viện hoàn toàn không bị ảnh hưởng.',
      confirmLabel: 'Ẩn người này',
    });
    if (!ok) return;
    await api.updatePerson(person.id, { is_hidden: true });
    setActive(null);
    toast.info('Đã ẩn khuôn mặt khỏi danh sách');
    refresh();
  }

  function toggleMergeSelect(id: string) {
    setMergeIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  async function handleMerge() {
    if (mergeIds.length < 2) return;
    const [targetId, ...sourceIds] = mergeIds;
    const targetPerson = people.find((p) => p.id === targetId);
    const ok = await confirm({
      title: `Gộp ${mergeIds.length} nhóm gương mặt thành 1 người?`,
      description: `Tất cả ảnh của các nhóm đã chọn sẽ được gom về "${targetPerson?.name || 'Người được chọn đầu tiên'}".`,
      confirmLabel: 'Gộp ngay',
    });
    if (!ok) return;
    await api.mergePeople(targetId, sourceIds);
    setMergeMode(false);
    setMergeIds([]);
    toast.success('Đã gộp nhóm gương mặt thành công');
    refresh();
  }

  async function handleToggleFavorite(item: MediaItem) {
    const updated = await api.updateMedia(item.id, { is_favorite: !item.is_favorite });
    setActive((prev) =>
      prev ? { ...prev, items: prev.items.map((m) => (m.id === updated.id ? updated : m)) } : null,
    );
  }

  if (active) {
    return (
      <div className="animate-page-in h-full overflow-y-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-6">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-4 select-none">
          <div className="flex items-center gap-4">
            <Button
              variant="secondary"
              size="icon"
              onClick={() => setActive(null)}
              aria-label="Quay lại"
            >
              <ArrowLeft className="h-4 w-4" />
            </Button>

            {active.person.cover_face_id && (
              <img
                src={faceCropUrl(active.person.cover_face_id)}
                alt=""
                className="h-16 w-16 rounded-full object-cover ring-2 ring-blue-500/50 shadow-lg"
              />
            )}

            <div>
              {editingName ? (
                <div className="flex items-center gap-2">
                  <TextField
                    autoFocus
                    value={nameInput}
                    onChange={(e) => setNameInput(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && saveName()}
                    placeholder="Nhập tên người này..."
                    className="w-56"
                  />
                  <Button size="sm" onClick={saveName}>
                    Lưu
                  </Button>
                  <Button variant="ghost" size="icon" onClick={() => setEditingName(false)}>
                    <X className="h-4 w-4" />
                  </Button>
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  <h1 className="font-display text-2xl sm:text-3xl font-semibold">
                    {active.person.name || 'Thêm tên...'}
                  </h1>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => setEditingName(true)}
                    aria-label="Đổi tên"
                  >
                    <Pencil className="h-4 w-4" />
                  </Button>
                </div>
              )}
              <p className="text-sm text-zinc-500">{active.items.length} ảnh xuất hiện</p>
            </div>
          </div>

          <Button
            variant="secondary"
            size="sm"
            leftIcon={<EyeOff className="h-4 w-4" />}
            onClick={() => hidePerson(active.person)}
          >
            Ẩn người này
          </Button>
        </div>

        <JustifiedGrid
          items={active.items}
          onToggleFavorite={handleToggleFavorite}
          onOpenLightbox={(idx) => setLightboxIndex(idx)}
        />

        {lightboxIndex !== null && (
          <Lightbox
            items={active.items}
            index={lightboxIndex}
            onChangeIndex={setLightboxIndex}
            onClose={() => setLightboxIndex(null)}
            publicBaseUrl={publicBaseUrl}
            defaultStripGps={defaultStripGps}
            onNavigateToPerson={(pid) => {
              setLightboxIndex(null);
              openPerson(pid);
            }}
            onItemUpdated={(u) =>
              setActive((prev) =>
                prev ? { ...prev, items: prev.items.map((m) => (m.id === u.id ? u : m)) } : null,
              )
            }
            onItemDeleted={(id) => {
              setActive((prev) =>
                prev ? { ...prev, items: prev.items.filter((m) => m.id !== id) } : null,
              );
              setLightboxIndex(null);
            }}
          />
        )}
      </div>
    );
  }

  return (
    <div className="animate-page-in h-full overflow-y-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-6 select-none">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold">Mọi người</h1>
          <p className="mt-0.5 text-sm text-zinc-500 dark:text-zinc-400">
            Tự động nhận diện và gom ảnh theo từng khuôn mặt
          </p>
        </div>

        {people.length >= 2 && (
          <div className="flex items-center gap-2">
            {mergeMode ? (
              <>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setMergeMode(false);
                    setMergeIds([]);
                  }}
                >
                  Hủy
                </Button>
                <Button
                  size="sm"
                  disabled={mergeIds.length < 2}
                  leftIcon={<GitMerge className="h-4 w-4" />}
                  onClick={handleMerge}
                >
                  Gộp ({mergeIds.length})
                </Button>
              </>
            ) : (
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<GitMerge className="h-4 w-4" />}
                onClick={() => setMergeMode(true)}
              >
                Gộp người trùng
              </Button>
            )}
          </div>
        )}
      </div>

      {showSkeleton ? (
        <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-6">
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <div key={i} className="flex flex-col items-center gap-2">
              <div className="aspect-square w-full rounded-full bg-zinc-200 dark:bg-zinc-900 animate-pulse" />
              <div className="h-3 w-16 rounded-full bg-zinc-200 dark:bg-zinc-900 animate-pulse" />
            </div>
          ))}
        </div>
      ) : hydrated && people.length === 0 ? (
        <div className="mt-20 flex flex-col items-center text-center px-4">
          <div className="flex h-20 w-20 items-center justify-center rounded-full bg-zinc-200/70 dark:bg-white/[0.05] text-zinc-400">
            <Users className="h-9 w-9" />
          </div>
          <h3 className="font-display mt-5 text-xl font-semibold">Chưa nhận diện được gương mặt nào</h3>
          <p className="mt-1.5 max-w-md text-sm text-zinc-500">
            Khi bạn tải ảnh chân dung lên (hoặc bấm Quét AI lại trong Cài đặt Admin), hệ thống sẽ tự
            tách khuôn mặt và gom từng người tại đây.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-7 gap-6">
          {people.map((person, idx) => {
            const selected = mergeIds.includes(person.id);
            return (
              <div
                key={person.id}
                style={{ animationDelay: `${Math.min(idx * 30, 240)}ms` }}
                onClick={() => (mergeMode ? toggleMergeSelect(person.id) : openPerson(person.id))}
                className="animate-tile-in group flex flex-col items-center text-center cursor-pointer"
              >
                <div
                  className={`relative aspect-square w-full max-w-[148px] overflow-hidden rounded-full border-2 transition-all duration-300 ${
                    selected
                      ? 'border-blue-500 scale-95 ring-4 ring-blue-500/25'
                      : 'border-zinc-200 dark:border-white/10 group-hover:border-blue-500/60 group-hover:scale-[1.04] shadow-lg'
                  }`}
                >
                  {person.cover_face_id ? (
                    <img
                      src={faceCropUrl(person.cover_face_id)}
                      alt={person.name || 'Person'}
                      loading="lazy"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center bg-zinc-200 dark:bg-zinc-800 text-zinc-400 dark:text-zinc-500">
                      <Users className="h-8 w-8" />
                    </div>
                  )}

                  {mergeMode && (
                    <div
                      className={`absolute top-2 right-2 flex h-6 w-6 items-center justify-center rounded-full border ${
                        selected
                          ? 'border-blue-500 bg-blue-500 text-white'
                          : 'border-white/80 bg-black/50 text-transparent'
                      }`}
                    >
                      <Check className="h-3.5 w-3.5 stroke-[3]" />
                    </div>
                  )}
                </div>

                <div className="mt-2.5 w-full truncate text-sm font-semibold group-hover:text-blue-500 transition-colors">
                  {person.name || <span className="italic text-zinc-500">Chưa đặt tên</span>}
                </div>
                <div className="text-xs text-zinc-500">{person.face_count} ảnh</div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
