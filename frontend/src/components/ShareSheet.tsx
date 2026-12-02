import { useState } from 'react';
import {
  Camera,
  Check,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Globe,
  Link2,
  Lock,
  MapPinOff,
} from 'lucide-react';
import { api } from '../lib/api';
import type { ShareLink, SharePrivacy, ShareTargetType } from '../types/api';
import {
  Button,
  Modal,
  SegmentedControl,
  SelectMenu,
  SwitchRow,
  TextField,
  useToast,
} from './ui';

interface Props {
  targetType: ShareTargetType;
  mediaId?: string;
  albumId?: string;
  targetTitle: string;
  publicBaseUrl?: string | null;
  defaultStripGps?: boolean;
  onClose: () => void;
}

const EXPIRY_OPTIONS = [
  { value: 'never', label: 'Không giới hạn', description: 'Hoạt động cho tới khi bạn thu hồi' },
  { value: '1', label: '24 giờ', description: 'Tự động hết hạn sau 1 ngày' },
  { value: '7', label: '7 ngày', description: 'Phù hợp chia sẻ nhanh trong tuần' },
  { value: '30', label: '30 ngày', description: 'Tự động hết hạn sau 1 tháng' },
];

export function ShareSheet({
  targetType,
  mediaId,
  albumId,
  targetTitle,
  publicBaseUrl,
  defaultStripGps = true,
  onClose,
}: Props) {
  const toast = useToast();
  const [privacy, setPrivacy] = useState<SharePrivacy>('unlisted');
  const [password, setPassword] = useState('');
  const [expiresDays, setExpiresDays] = useState<string>('never');
  const [allowOriginal, setAllowOriginal] = useState(false);
  const [allowResized, setAllowResized] = useState(true);
  const [showExif, setShowExif] = useState(true);
  const [stripGps, setStripGps] = useState(defaultStripGps);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [created, setCreated] = useState<ShareLink | null>(null);
  const [copied, setCopied] = useState(false);

  const shareUrl = created
    ? `${(publicBaseUrl || window.location.origin).replace(/\/$/, '')}/s/${created.token}`
    : '';

  async function handleCreate() {
    setError('');
    if (privacy === 'protected' && password.trim().length < 4) {
      return setError('Mật khẩu bảo vệ cần ít nhất 4 ký tự.');
    }
    setLoading(true);
    try {
      let expires_at: string | null = null;
      if (expiresDays !== 'never') {
        const d = new Date();
        d.setDate(d.getDate() + Number(expiresDays));
        expires_at = d.toISOString();
      }
      const link = await api.createShare({
        target_type: targetType,
        media_id: targetType === 'media' ? mediaId : null,
        album_id: targetType === 'album' ? albumId : null,
        privacy,
        password: privacy === 'protected' ? password : null,
        expires_at,
        allow_download_original: allowOriginal,
        allow_download_resized: allowResized,
        show_camera_exif: showExif,
        strip_gps: stripGps,
      });
      setCreated(link);
      toast.success('Đã tạo liên kết chia sẻ');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Không thể tạo liên kết chia sẻ');
    } finally {
      setLoading(false);
    }
  }

  async function copyUrl() {
    if (!shareUrl) return;
    await navigator.clipboard.writeText(shareUrl);
    setCopied(true);
    toast.success('Đã sao chép liên kết vào bộ nhớ tạm');
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <Modal open onClose={onClose} title="Chia sẻ liên kết" subtitle={targetTitle}>
      {created ? (
        <div className="space-y-4">
          <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-4 space-y-2.5">
            <div className="text-xs font-medium text-emerald-600 dark:text-emerald-300">
              Liên kết chia sẻ đã sẵn sàng!
            </div>
            <div className="flex items-center gap-2">
              <TextField readOnly value={shareUrl} className="font-mono text-xs" />
              <Button
                size="sm"
                onClick={copyUrl}
                leftIcon={copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                className="shrink-0 h-11"
              >
                {copied ? 'Đã copy' : 'Copy'}
              </Button>
            </div>
          </div>

          <div className="flex items-center justify-between pt-1">
            <a
              href={shareUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-500 hover:text-blue-400"
            >
              <ExternalLink className="h-3.5 w-3.5" /> Mở thử trang chia sẻ
            </a>
            <Button variant="secondary" size="sm" onClick={onClose}>
              Xong
            </Button>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {error && (
            <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-600 dark:text-red-200">
              {error}
            </div>
          )}

          <SegmentedControl
            value={privacy}
            onChange={setPrivacy}
            options={[
              { value: 'unlisted', label: 'Ẩn danh', icon: <Link2 className="h-3.5 w-3.5" /> },
              { value: 'public', label: 'Công khai', icon: <Globe className="h-3.5 w-3.5" /> },
              { value: 'protected', label: 'Mật khẩu', icon: <Lock className="h-3.5 w-3.5" /> },
            ]}
          />

          {privacy === 'protected' && (
            <TextField
              label="Mật khẩu xem link"
              type="password"
              leftIcon={<Lock className="h-4 w-4" />}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Nhập mật khẩu bảo vệ..."
            />
          )}

          <SelectMenu
            label="Thời hạn liên kết"
            value={expiresDays}
            onChange={setExpiresDays}
            options={EXPIRY_OPTIONS.map((o) => ({
              ...o,
              icon: <Clock className="h-3.5 w-3.5 text-zinc-400" />,
            }))}
          />

          <div className="space-y-2">
            <SwitchRow
              compact
              checked={stripGps}
              onChange={setStripGps}
              icon={<MapPinOff className="h-3.5 w-3.5 text-emerald-500" />}
              title="Ẩn tọa độ GPS (vị trí chụp)"
            />
            <SwitchRow
              compact
              checked={showExif}
              onChange={setShowExif}
              icon={<Camera className="h-3.5 w-3.5 text-blue-500" />}
              title="Hiển thị thông số máy ảnh (EXIF)"
            />
            <SwitchRow
              compact
              checked={allowResized}
              onChange={setAllowResized}
              icon={<Download className="h-3.5 w-3.5 text-zinc-500" />}
              title="Cho phép tải bản xem trước dung lượng nhẹ"
            />
            <SwitchRow
              compact
              checked={allowOriginal}
              onChange={setAllowOriginal}
              icon={<Download className="h-3.5 w-3.5 text-amber-500" />}
              title="Cho phép tải file gốc chất lượng cao"
            />
          </div>

          <Button loading={loading} onClick={handleCreate} className="w-full">
            Tạo liên kết chia sẻ
          </Button>
        </div>
      )}
    </Modal>
  );
}
