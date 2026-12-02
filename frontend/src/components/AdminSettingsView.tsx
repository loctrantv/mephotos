import { useEffect, useState, type FormEvent } from 'react';
import {
  CheckCircle2,
  Cpu,
  Globe,
  HardDrive,
  Loader2,
  MapPin,
  RefreshCw,
  Save,
  Shield,
  Sparkles,
  UserPlus,
  Users,
  XCircle,
} from 'lucide-react';
import { api } from '../lib/api';
import type { AiStatusResponse, AppSettings } from '../types/api';
import { Button, PageHeader, SwitchRow, TextField, useToast } from './ui';

interface Props {
  onUpdated: (settings: AppSettings) => void;
}

export function AdminSettingsView({ onUpdated }: Props) {
  const toast = useToast();
  const [siteName, setSiteName] = useState('');
  const [publicUrl, setPublicUrl] = useState('');
  const [quotaGb, setQuotaGb] = useState('100');
  const [stripGps, setStripGps] = useState(true);
  const [allowReg, setAllowReg] = useState(false);
  const [saving, setSaving] = useState(false);

  const [aiStatus, setAiStatus] = useState<AiStatusResponse | null>(null);
  const [reindexing, setReindexing] = useState(false);

  async function refreshAiStatus() {
    try {
      setAiStatus(await api.getAiStatus());
    } catch {
      // ignore
    }
  }

  useEffect(() => {
    api.getAdminSettings().then((s) => {
      setSiteName(s.site_name);
      setPublicUrl(s.public_base_url || '');
      setQuotaGb(String(Math.round(s.default_quota_bytes / 1024 ** 3)));
      setStripGps(s.default_strip_gps);
      setAllowReg(s.allow_registration);
    });
    refreshAiStatus();
  }, []);

  async function handleReindex(force: boolean) {
    setReindexing(true);
    try {
      const res = await api.triggerAiReindex(force);
      toast.success(`Đã đưa ${res.queued} ảnh vào hàng đợi phân tích thông minh`);
      setTimeout(refreshAiStatus, 1500);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể kích hoạt quét AI');
    } finally {
      setReindexing(false);
    }
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const updated = await api.updateAdminSettings({
        site_name: siteName.trim(),
        public_base_url: publicUrl.trim(),
        default_quota_gb: Math.max(1, Number(quotaGb) || 100),
        default_strip_gps: stripGps,
        allow_registration: allowReg,
      });
      onUpdated(updated);
      toast.success('Đã lưu cấu hình hệ thống');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể lưu cấu hình');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="animate-page-in h-full overflow-y-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-6 select-none">
      <div className="w-full">
        <PageHeader
          title="Cài đặt hệ thống"
          subtitle="Quản trị tên thư viện, tên miền, quyền riêng tư và công cụ nhận diện thông minh"
        />

        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          <form
            onSubmit={handleSave}
            className="xl:col-span-7 space-y-4 rounded-3xl border border-zinc-200/80 dark:border-white/[0.08] bg-white dark:bg-zinc-900/65 p-5 sm:p-6 shadow-sm"
          >
            <div className="border-b border-zinc-200/70 dark:border-white/[0.06] pb-3">
              <h2 className="font-display text-lg font-semibold">Cấu hình chung</h2>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Thông tin hiển thị, hạn mức lưu trữ và quyền chia sẻ mặc định
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <TextField
                label="Tên thư viện"
                leftIcon={<Sparkles className="h-4 w-4" />}
                required
                value={siteName}
                onChange={(e) => setSiteName(e.target.value)}
              />
              <TextField
                label="Hạn mức mặc định (GB)"
                type="number"
                leftIcon={<HardDrive className="h-4 w-4" />}
                min={1}
                max={100000}
                value={quotaGb}
                onChange={(e) => setQuotaGb(e.target.value)}
              />
            </div>

            <TextField
              label="Domain công khai"
              type="url"
              leftIcon={<Globe className="h-4 w-4" />}
              value={publicUrl}
              onChange={(e) => setPublicUrl(e.target.value)}
              placeholder="https://photos.yourdomain.com"
            />

            <div className="space-y-2.5 pt-1">
              <SwitchRow
                checked={stripGps}
                onChange={setStripGps}
                icon={<Shield className="h-4 w-4 text-emerald-500" />}
                title="Mặc định ẩn tọa độ GPS khi chia sẻ"
                description="Áp dụng mặc định khi tạo link chia sẻ ảnh / album mới"
              />
              <SwitchRow
                checked={allowReg}
                onChange={setAllowReg}
                icon={<UserPlus className="h-4 w-4 text-blue-500" />}
                title="Cho phép tự đăng ký tài khoản"
                description="Mở hoặc khóa nút đăng ký cho người dùng mới tại trang đăng nhập"
              />
            </div>

            <div className="pt-2">
              <Button type="submit" loading={saving} leftIcon={<Save className="h-4 w-4" />}>
                Lưu cấu hình
              </Button>
            </div>
          </form>

          {/* AI Engine Status & Re-indexing Card */}
          {aiStatus && (
            <div className="xl:col-span-5 rounded-3xl border border-zinc-200/80 dark:border-white/[0.08] bg-white dark:bg-zinc-900/65 p-5 sm:p-6 shadow-sm space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-violet-500/15 text-violet-500 dark:text-violet-400">
                    <Cpu className="h-5 w-5" />
                  </div>
                  <div>
                    <h2 className="font-display text-lg font-semibold">
                      Phân tích thông minh
                    </h2>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">
                      Nhận diện gương mặt, nội dung &amp; địa điểm
                    </p>
                  </div>
                </div>

                {aiStatus.ml_online ? (
                  aiStatus.models_ready ? (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-3 py-1 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                      <CheckCircle2 className="h-3.5 w-3.5" /> Đang hoạt động
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/15 px-3 py-1 text-xs font-semibold text-amber-600 dark:text-amber-400">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" /> Đang chuẩn bị...
                    </span>
                  )
                ) : (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-red-500/15 px-3 py-1 text-xs font-semibold text-red-600 dark:text-red-400">
                    <XCircle className="h-3.5 w-3.5" /> Tạm ngắt
                  </span>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-2xl border border-zinc-200/80 dark:border-white/[0.07] bg-zinc-50 dark:bg-zinc-950/60 p-3.5">
                  <div className="text-xs text-zinc-500">Đã phân tích</div>
                  <div className="mt-1 text-lg font-semibold tabular-nums">
                    {aiStatus.stats.embedded_media} / {aiStatus.stats.total_ready_media}
                  </div>
                </div>
                <div className="rounded-2xl border border-zinc-200/80 dark:border-white/[0.07] bg-zinc-50 dark:bg-zinc-950/60 p-3.5">
                  <div className="flex items-center gap-1 text-xs text-zinc-500">
                    <Users className="h-3 w-3" /> Số người
                  </div>
                  <div className="mt-1 text-lg font-semibold tabular-nums">
                    {aiStatus.stats.total_people}
                  </div>
                </div>
                <div className="rounded-2xl border border-zinc-200/80 dark:border-white/[0.07] bg-zinc-50 dark:bg-zinc-950/60 p-3.5">
                  <div className="text-xs text-zinc-500">Khuôn mặt</div>
                  <div className="mt-1 text-lg font-semibold tabular-nums">
                    {aiStatus.stats.detected_faces}
                  </div>
                </div>
                <div className="rounded-2xl border border-zinc-200/80 dark:border-white/[0.07] bg-zinc-50 dark:bg-zinc-950/60 p-3.5">
                  <div className="flex items-center gap-1 text-xs text-zinc-500">
                    <MapPin className="h-3 w-3" /> Có địa điểm
                  </div>
                  <div className="mt-1 text-lg font-semibold tabular-nums">
                    {aiStatus.stats.geolocated_media}
                  </div>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row xl:flex-col gap-2.5">
                <Button
                  size="sm"
                  className="w-full"
                  loading={reindexing}
                  leftIcon={<Sparkles className="h-4 w-4" />}
                  onClick={() => handleReindex(false)}
                >
                  Quét ảnh chưa phân tích
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  className="w-full"
                  loading={reindexing}
                  leftIcon={<RefreshCw className="h-4 w-4" />}
                  onClick={() => handleReindex(true)}
                >
                  Quét lại toàn bộ thư viện
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
