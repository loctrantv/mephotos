import { useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Database,
  Globe,
  HardDrive,
  Lock,
  Mail,
  RefreshCw,
  Shield,
  Sparkles,
  User,
  UserPlus,
  XCircle,
} from 'lucide-react';
import { api, setStoredToken } from '../lib/api';
import type { SetupStatus, UserPublic } from '../types/api';
import { Button, SwitchRow, TextField, useToast } from './ui';

interface Props {
  initialStatus: SetupStatus;
  onComplete: (user: UserPublic) => void;
}

export function SetupWizard({ initialStatus, onComplete }: Props) {
  const toast = useToast();
  const [status, setStatus] = useState<SetupStatus>(initialStatus);
  const [checking, setChecking] = useState(false);
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [username, setUsername] = useState('admin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const [siteName, setSiteName] = useState(initialStatus.site_name || 'mephotos');
  const [publicUrl, setPublicUrl] = useState(window.location.origin);
  const [quotaGb, setQuotaGb] = useState(String(initialStatus.default_quota_gb || 100));
  const [stripGps, setStripGps] = useState(true);
  const [allowReg, setAllowReg] = useState(false);

  const systemReady = status.db_ok && status.storage.writable;

  const passwordStrength = (() => {
    let score = 0;
    if (password.length >= 8) score++;
    if (password.length >= 12) score++;
    if (/[A-Z]/.test(password) && /[a-z]/.test(password)) score++;
    if (/[0-9]/.test(password) || /[^A-Za-z0-9]/.test(password)) score++;
    return score;
  })();

  async function recheck() {
    setChecking(true);
    setError('');
    try {
      const fresh = await api.getSetupStatus();
      setStatus(fresh);
      toast.info('Đã cập nhật trạng thái hệ thống');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Không thể kiểm tra hệ thống');
    } finally {
      setChecking(false);
    }
  }

  function nextFromStep2() {
    setError('');
    if (username.trim().length < 3) return setError('Username cần tối thiểu 3 ký tự.');
    if (!email.includes('@')) return setError('Email không hợp lệ.');
    if (password.length < 8) return setError('Mật khẩu cần tối thiểu 8 ký tự.');
    if (password !== confirmPassword) return setError('Mật khẩu xác nhận không khớp.');
    setStep(3);
  }

  async function finishSetup() {
    setError('');
    setSubmitting(true);
    try {
      const res = await api.initSetup({
        username: username.trim(),
        email: email.trim(),
        password,
        site_name: siteName.trim() || 'mephotos',
        public_base_url: publicUrl.trim() || window.location.origin,
        default_quota_gb: Math.max(1, Number(quotaGb) || 100),
        default_strip_gps: stripGps,
        allow_registration: allowReg,
      });
      setStoredToken(res.token);
      window.history.replaceState({}, '', '/');
      toast.success('Khởi tạo thành công! Chào mừng đến với mephotos.');
      onComplete(res.user);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Khởi tạo thất bại');
      setSubmitting(false);
    }
  }

  return (
    <div className="relative min-h-screen overflow-hidden bg-zinc-950 text-zinc-100 flex items-center justify-center p-4 sm:p-6 select-none">
      <div className="pointer-events-none absolute -top-40 left-1/2 -translate-x-1/2 h-[420px] w-[720px] rounded-full bg-gradient-to-tr from-blue-600/20 via-indigo-500/15 to-cyan-400/15 blur-3xl" />

      <div className="animate-modal-in relative w-full max-w-xl rounded-3xl border border-white/[0.08] bg-zinc-900/85 glass-panel p-6 sm:p-8 shadow-2xl">
        <div className="flex items-center gap-3.5">
          <img src="/icon.svg" alt="mephotos" className="h-12 w-12 rounded-2xl shadow-lg" />
          <div>
            <h1 className="font-display text-2xl font-semibold text-white">
              Thiết lập {siteName || 'mephotos'}
            </h1>
            <p className="text-sm text-zinc-400">
              Khởi tạo thư viện ảnh cá nhân của bạn — chỉ mất 30 giây.
            </p>
          </div>
        </div>

        {/* Stepper */}
        <div className="mt-7 grid grid-cols-3 gap-2.5">
          {[
            { n: 1 as const, label: 'Hệ thống' },
            { n: 2 as const, label: 'Tài khoản Admin' },
            { n: 3 as const, label: 'Cấu hình' },
          ].map(({ n, label }) => {
            const done = step > n;
            const active = step === n;
            return (
              <div
                key={n}
                className={`flex items-center gap-2 rounded-2xl border px-3 py-2.5 text-xs font-medium transition ${
                  active
                    ? 'border-blue-500/60 bg-blue-500/12 text-white'
                    : done
                      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                      : 'border-white/[0.06] bg-white/[0.02] text-zinc-500'
                }`}
              >
                <span
                  className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${
                    active
                      ? 'bg-blue-500 text-white'
                      : done
                        ? 'bg-emerald-500 text-zinc-950'
                        : 'bg-zinc-800 text-zinc-400'
                  }`}
                >
                  {done ? <Check className="h-3 w-3" /> : n}
                </span>
                <span className="truncate">{label}</span>
              </div>
            );
          })}
        </div>

        {error && (
          <div className="mt-5 flex items-center gap-2.5 rounded-2xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-xs text-red-200">
            <XCircle className="h-4 w-4 shrink-0 text-red-400" />
            <span>{error}</span>
          </div>
        )}

        {/* Step 1 */}
        {step === 1 && (
          <div className="mt-6 space-y-3">
            <div className="flex items-center justify-between rounded-2xl border border-white/[0.07] bg-zinc-950/60 px-4 py-3.5">
              <div className="flex items-center gap-3">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-500/10 text-blue-400">
                  <Database className="h-4 w-4" />
                </div>
                <div>
                  <div className="text-sm font-medium text-white">Cơ sở dữ liệu</div>
                  <div className="text-xs text-zinc-400">Kết nối và khởi tạo dữ liệu</div>
                </div>
              </div>
              {status.db_ok ? (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-3 py-1 text-xs font-medium text-emerald-300">
                  <CheckCircle2 className="h-3.5 w-3.5" /> Sẵn sàng
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-red-500/15 px-3 py-1 text-xs font-medium text-red-300">
                  <XCircle className="h-3.5 w-3.5" /> Lỗi kết nối
                </span>
              )}
            </div>

            <div className="flex items-center justify-between rounded-2xl border border-white/[0.07] bg-zinc-950/60 px-4 py-3.5">
              <div className="flex items-center gap-3">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-violet-500/10 text-violet-400">
                  <HardDrive className="h-4 w-4" />
                </div>
                <div>
                  <div className="text-sm font-medium text-white">Bộ nhớ lưu trữ</div>
                  <div className="text-xs text-zinc-400 font-mono">{status.storage.path}</div>
                </div>
              </div>
              {status.storage.writable ? (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-3 py-1 text-xs font-medium text-emerald-300">
                  <CheckCircle2 className="h-3.5 w-3.5" /> Ghi được
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-red-500/15 px-3 py-1 text-xs font-medium text-red-300">
                  <XCircle className="h-3.5 w-3.5" /> Không ghi được
                </span>
              )}
            </div>

            <div className="flex items-center justify-between rounded-2xl border border-white/[0.07] bg-zinc-950/60 px-4 py-3.5">
              <div className="flex items-center gap-3">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-cyan-500/10 text-cyan-400">
                  <Sparkles className="h-4 w-4" />
                </div>
                <div>
                  <div className="text-sm font-medium text-white">mephotos</div>
                  <div className="text-xs text-zinc-400">Phiên bản v{status.version}</div>
                </div>
              </div>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-blue-500/15 px-3 py-1 text-xs font-medium text-blue-300">
                Online
              </span>
            </div>

            <div className="pt-4 flex items-center justify-between">
              <Button
                variant="secondary"
                onClick={recheck}
                loading={checking}
                leftIcon={<RefreshCw className="h-4 w-4" />}
              >
                Kiểm tra lại
              </Button>
              <Button
                disabled={!systemReady}
                onClick={() => setStep(2)}
                rightIcon={<ArrowRight className="h-4 w-4" />}
              >
                Tiếp tục
              </Button>
            </div>
          </div>
        )}

        {/* Step 2 */}
        {step === 2 && (
          <div className="mt-6 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <TextField
                surface="dark"
                label="Tên đăng nhập (Admin)"
                leftIcon={<User className="h-4 w-4" />}
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="admin"
              />
              <TextField
                surface="dark"
                label="Email"
                type="email"
                leftIcon={<Mail className="h-4 w-4" />}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@domain.com"
              />
            </div>

            <div>
              <TextField
                surface="dark"
                label="Mật khẩu (tối thiểu 8 ký tự)"
                type="password"
                leftIcon={<Lock className="h-4 w-4" />}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••••••"
              />
              {password.length > 0 && (
                <div className="mt-2 flex gap-1.5">
                  {[1, 2, 3, 4].map((lvl) => (
                    <div
                      key={lvl}
                      className={`h-1 flex-1 rounded-full transition-colors ${
                        passwordStrength >= lvl
                          ? passwordStrength >= 3
                            ? 'bg-emerald-500'
                            : 'bg-amber-500'
                          : 'bg-zinc-800'
                      }`}
                    />
                  ))}
                </div>
              )}
            </div>

            <TextField
              surface="dark"
              label="Xác nhận mật khẩu"
              type="password"
              leftIcon={<Lock className="h-4 w-4" />}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && nextFromStep2()}
              placeholder="Nhập lại mật khẩu"
            />

            <div className="pt-3 flex items-center justify-between">
              <Button
                variant="secondary"
                onClick={() => setStep(1)}
                leftIcon={<ArrowLeft className="h-4 w-4" />}
              >
                Quay lại
              </Button>
              <Button
                onClick={nextFromStep2}
                rightIcon={<ArrowRight className="h-4 w-4" />}
              >
                Tiếp tục
              </Button>
            </div>
          </div>
        )}

        {/* Step 3 */}
        {step === 3 && (
          <div className="mt-6 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <TextField
                surface="dark"
                label="Tên thư viện ảnh"
                value={siteName}
                onChange={(e) => setSiteName(e.target.value)}
              />
              <TextField
                surface="dark"
                label="Hạn mức mặc định (GB)"
                type="number"
                min={1}
                max={100000}
                value={quotaGb}
                onChange={(e) => setQuotaGb(e.target.value)}
              />
            </div>

            <TextField
              surface="dark"
              label="Domain công khai (dùng cho link chia sẻ)"
              type="url"
              leftIcon={<Globe className="h-4 w-4" />}
              value={publicUrl}
              onChange={(e) => setPublicUrl(e.target.value)}
              placeholder="https://photos.yourdomain.com"
            />

            <div className="space-y-2.5 pt-1">
              <SwitchRow
                surface="dark"
                checked={stripGps}
                onChange={setStripGps}
                icon={<Shield className="h-4 w-4 text-emerald-400" />}
                title="Mặc định ẩn tọa độ GPS"
                description="Không lộ vị trí nhà riêng trên link chia sẻ công khai"
              />
              <SwitchRow
                surface="dark"
                checked={allowReg}
                onChange={setAllowReg}
                icon={<UserPlus className="h-4 w-4 text-blue-400" />}
                title="Cho phép tự đăng ký tài khoản"
                description="Nên tắt nếu chỉ dùng riêng cho cá nhân / gia đình"
              />
            </div>

            <div className="pt-3 flex items-center justify-between">
              <Button
                variant="secondary"
                onClick={() => setStep(2)}
                leftIcon={<ArrowLeft className="h-4 w-4" />}
              >
                Quay lại
              </Button>
              <Button
                loading={submitting}
                onClick={finishSetup}
                leftIcon={<Lock className="h-4 w-4" />}
                className="bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500"
              >
                {submitting ? 'Đang khởi tạo...' : 'Hoàn tất & Khóa Setup'}
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
