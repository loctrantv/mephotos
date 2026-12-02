import { useEffect, useState, type FormEvent } from 'react';
import {
  Camera,
  Download,
  Eye,
  Lock,
  Maximize2,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { ApiHttpError, api, publicShareFileUrl } from '../lib/api';
import { formatDateTime } from '../lib/format';
import type { PublicShareResponse } from '../types/api';
import { JustifiedGrid } from './JustifiedGrid';
import { Lightbox } from './Lightbox';
import { Button, TextField } from './ui';

interface Props {
  token: string;
}

export function PublicShareView({ token }: Props) {
  const [data, setData] = useState<PublicShareResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [needsPassword, setNeedsPassword] = useState(false);
  const [password, setPassword] = useState('');
  const [unlockedPassword, setUnlockedPassword] = useState<string | undefined>(undefined);
  const [error, setError] = useState('');
  const [notFound, setNotFound] = useState(false);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);

  async function load(pwd?: string) {
    setLoading(true);
    setError('');
    try {
      const res = await api.getPublicShare(token, pwd);
      setData(res);
      setNeedsPassword(false);
      setUnlockedPassword(pwd);
      document.title = res.album
        ? `${res.album.title} — mephotos`
        : res.items[0]?.title || res.items[0]?.original_filename || 'mephotos Share';
    } catch (err) {
      if (err instanceof ApiHttpError && err.status === 401) {
        setNeedsPassword(true);
        if (pwd) setError('Mật khẩu không chính xác. Vui lòng thử lại.');
      } else {
        setNotFound(true);
        setError(err instanceof Error ? err.message : 'Liên kết không tồn tại hoặc đã hết hạn.');
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, [token]);

  function handleUnlock(e: FormEvent) {
    e.preventDefault();
    if (!password.trim()) return;
    load(password);
  }

  if (loading && !needsPassword) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-zinc-950 text-zinc-400 text-sm">
        Đang tải bộ sưu tập chia sẻ...
      </div>
    );
  }

  if (needsPassword) {
    return (
      <div className="relative flex min-h-screen items-center justify-center bg-zinc-950 text-zinc-100 p-4 overflow-hidden select-none">
        <div className="pointer-events-none absolute -top-32 left-1/2 -translate-x-1/2 h-80 w-[520px] rounded-full bg-blue-600/20 blur-3xl" />
        <form
          onSubmit={handleUnlock}
          className="animate-modal-in relative w-full max-w-sm rounded-3xl border border-white/10 bg-zinc-900/85 glass-panel p-7 shadow-2xl text-center"
        >
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-blue-500/15 text-blue-400">
            <Lock className="h-6 w-6" />
          </div>
          <h1 className="mt-4 text-lg font-semibold text-white">Liên kết được bảo vệ</h1>
          <p className="mt-1 text-xs text-zinc-400">
            Nhập mật khẩu để xem ảnh được chia sẻ với bạn
          </p>

          <div className="mt-5 text-left">
            <TextField
              surface="dark"
              type="password"
              autoFocus
              leftIcon={<Lock className="h-4 w-4" />}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Nhập mật khẩu..."
              error={error || undefined}
            />
          </div>

          <Button type="submit" loading={loading} className="mt-4 w-full">
            Mở khóa
          </Button>
        </form>
      </div>
    );
  }

  if (notFound || !data) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-zinc-950 text-zinc-200 p-6 text-center">
        <XCircle className="h-12 w-12 text-zinc-600" />
        <h1 className="mt-4 text-lg font-semibold">Không tìm thấy liên kết</h1>
        <p className="mt-1 text-sm text-zinc-400">
          {error || 'Liên kết chia sẻ này đã bị thu hồi hoặc hết hạn.'}
        </p>
      </div>
    );
  }

  const singlePhoto = data.target_type === 'media' ? data.items[0] : null;
  const canDownload = data.allow_download_original || data.allow_download_resized;

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      <header className="sticky top-0 z-20 border-b border-white/[0.07] bg-zinc-950/85 glass-panel">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-4 sm:px-6 py-3.5">
          <div className="flex items-center gap-3 min-w-0">
            <img src="/icon.svg" alt="Logo" className="h-8 w-8 rounded-xl shrink-0" />
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold text-white">
                {data.album
                  ? data.album.title
                  : singlePhoto?.title || singlePhoto?.original_filename || 'Ảnh được chia sẻ'}
              </div>
              <div className="flex items-center gap-2 text-[11px] text-zinc-400">
                <span className="inline-flex items-center gap-1">
                  <Eye className="h-3 w-3" /> {data.view_count} lượt xem
                </span>
                {data.strip_gps && (
                  <span className="inline-flex items-center gap-1 text-emerald-400">
                    <ShieldCheck className="h-3 w-3" /> Đã ẩn GPS
                  </span>
                )}
              </div>
            </div>
          </div>

          {singlePhoto && canDownload && (
            <a
              href={publicShareFileUrl(token, {
                mediaId: singlePhoto.id,
                variant: data.allow_download_original ? 'original' : 'preview',
                password: unlockedPassword,
                download: true,
              })}
              download
              className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-500 transition"
            >
              <Download className="h-3.5 w-3.5" />
              {data.allow_download_original ? 'Tải ảnh gốc' : 'Tải ảnh'}
            </a>
          )}
        </div>
      </header>

      {singlePhoto ? (
        <main className="mx-auto max-w-6xl px-4 sm:px-6 py-6">
          <div
            onClick={() => setLightboxIndex(0)}
            className="group relative flex items-center justify-center overflow-hidden rounded-3xl border border-white/[0.08] bg-black min-h-[55vh] max-h-[75vh] cursor-zoom-in"
          >
            <img
              src={publicShareFileUrl(token, {
                mediaId: singlePhoto.id,
                variant: 'preview',
                password: unlockedPassword,
              })}
              alt={singlePhoto.title || singlePhoto.original_filename}
              className="max-h-[75vh] w-auto object-contain"
            />
            <span className="absolute bottom-4 right-4 inline-flex items-center gap-1.5 rounded-full bg-black/70 glass-panel px-3.5 py-1.5 text-xs font-medium text-white opacity-0 group-hover:opacity-100 transition">
              <Maximize2 className="h-3.5 w-3.5" /> Xem toàn màn hình
            </span>
          </div>

          <div className="mt-5 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-white/[0.07] bg-zinc-900/60 px-5 py-4">
            <div>
              <h2 className="font-display text-2xl font-semibold text-white">
                {singlePhoto.title || singlePhoto.original_filename}
              </h2>
              {singlePhoto.description && (
                <p className="mt-1 text-sm text-zinc-400">{singlePhoto.description}</p>
              )}
              <div className="mt-1 text-xs text-zinc-500">
                Chụp lúc {formatDateTime(singlePhoto.taken_at)}
                {singlePhoto.width && singlePhoto.height
                  ? ` · ${singlePhoto.width} × ${singlePhoto.height} px`
                  : ''}
              </div>
            </div>

            {data.show_camera_exif && (
              <div className="flex flex-wrap items-center gap-2">
                {(singlePhoto.camera_make || singlePhoto.camera_model) && (
                  <span className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-zinc-950 px-3 py-1.5 text-xs font-medium text-zinc-200">
                    <Camera className="h-3.5 w-3.5 text-blue-400" />
                    {[singlePhoto.camera_make, singlePhoto.camera_model].filter(Boolean).join(' ')}
                  </span>
                )}
                {singlePhoto.lens_model && (
                  <span className="rounded-xl border border-white/10 bg-zinc-950 px-3 py-1.5 text-xs text-zinc-300">
                    {singlePhoto.lens_model}
                  </span>
                )}
                {[
                  singlePhoto.focal_length ? `${Math.round(singlePhoto.focal_length)}mm` : null,
                  singlePhoto.aperture ? `f/${singlePhoto.aperture}` : null,
                  singlePhoto.shutter_speed ? `${singlePhoto.shutter_speed}s` : null,
                  singlePhoto.iso ? `ISO ${singlePhoto.iso}` : null,
                ]
                  .filter(Boolean)
                  .map((spec) => (
                    <span
                      key={spec}
                      className="rounded-xl border border-white/10 bg-zinc-950 px-2.5 py-1.5 font-mono text-xs text-zinc-300"
                    >
                      {spec}
                    </span>
                  ))}
              </div>
            )}
          </div>
        </main>
      ) : (
        <main className="mx-auto max-w-[1600px] px-4 sm:px-6 py-6">
          {data.album && (
            <div className="mb-6">
              <h1 className="text-2xl font-semibold text-white">{data.album.title}</h1>
              {data.album.description && (
                <p className="mt-1 text-sm text-zinc-400">{data.album.description}</p>
              )}
              <div className="mt-1 text-xs text-zinc-500">{data.items.length} ảnh</div>
            </div>
          )}

          <JustifiedGrid
            items={data.items}
            groupByDay={false}
            readOnly
            onOpenLightbox={(idx) => setLightboxIndex(idx)}
            getThumbUrl={(item) =>
              publicShareFileUrl(token, {
                mediaId: item.id,
                variant: 'thumb_sm',
                password: unlockedPassword,
              })
            }
          />
        </main>
      )}

      {lightboxIndex !== null && (
        <Lightbox
          items={data.items}
          index={lightboxIndex}
          onChangeIndex={setLightboxIndex}
          onClose={() => setLightboxIndex(null)}
          readOnly
          allowDownloadOriginal={data.allow_download_original}
          allowDownloadResized={data.allow_download_resized}
          showCameraExif={data.show_camera_exif}
          getPreviewUrl={(item) =>
            publicShareFileUrl(token, {
              mediaId: item.id,
              variant: 'preview',
              password: unlockedPassword,
            })
          }
          getThumbUrl={(item) =>
            publicShareFileUrl(token, {
              mediaId: item.id,
              variant: 'thumb_sm',
              password: unlockedPassword,
            })
          }
          getDownloadUrl={(item, variant) =>
            publicShareFileUrl(token, {
              mediaId: item.id,
              variant,
              password: unlockedPassword,
              download: true,
            })
          }
        />
      )}
    </div>
  );
}
