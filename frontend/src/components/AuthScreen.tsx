import { useState, type FormEvent } from 'react';
import { Lock, LogIn, Mail, User, UserPlus, XCircle } from 'lucide-react';
import { api, setStoredToken } from '../lib/api';
import type { SetupStatus, UserPublic } from '../types/api';
import { Button, SegmentedControl, TextField } from './ui';

interface Props {
  setupStatus: SetupStatus;
  onSuccess: (user: UserPublic) => void;
}

export function AuthScreen({ setupStatus, onSuccess }: Props) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [identifier, setIdentifier] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res =
        mode === 'login'
          ? await api.login(identifier.trim(), password)
          : await api.register(username.trim(), email.trim(), password);
      setStoredToken(res.token);
      onSuccess(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Đăng nhập thất bại');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="relative min-h-screen overflow-hidden bg-zinc-50 text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100 flex items-center justify-center p-4 select-none">
      <div className="pointer-events-none absolute -top-36 left-1/2 -translate-x-1/2 h-[380px] w-[620px] rounded-full bg-gradient-to-tr from-blue-600/20 via-indigo-500/15 to-violet-500/15 blur-3xl" />

      <div className="animate-modal-in relative w-full max-w-md rounded-3xl border border-zinc-200/90 dark:border-white/[0.08] bg-white/90 dark:bg-zinc-900/85 glass-panel p-7 sm:p-8 shadow-2xl">
        <div className="flex flex-col items-center text-center">
          <img src="/icon.svg" alt="Logo" className="h-14 w-14 rounded-2xl shadow-lg" />
          <h1 className="font-display mt-4 text-3xl font-bold text-zinc-900 dark:text-white">
            {setupStatus.site_name}
          </h1>
          <p className="mt-1.5 text-sm text-zinc-500 dark:text-zinc-400">
            {mode === 'login'
              ? 'Đăng nhập để mở thư viện ảnh của bạn'
              : 'Tạo tài khoản thư viện mới'}
          </p>
        </div>

        {setupStatus.allow_registration && (
          <div className="mt-5">
            <SegmentedControl
              value={mode}
              onChange={(m) => {
                setError('');
                setMode(m);
              }}
              options={[
                { value: 'login', label: 'Đăng nhập', icon: <LogIn className="h-3.5 w-3.5" /> },
                { value: 'register', label: 'Đăng ký', icon: <UserPlus className="h-3.5 w-3.5" /> },
              ]}
            />
          </div>
        )}

        {error && (
          <div className="mt-5 flex items-center gap-2 rounded-2xl border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-600 dark:text-red-200">
            <XCircle className="h-4 w-4 shrink-0 text-red-500 dark:text-red-400" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          {mode === 'login' ? (
            <TextField
              label="Email hoặc Username"
              leftIcon={<User className="h-4 w-4" />}
              required
              autoFocus
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              placeholder="admin"
            />
          ) : (
            <>
              <TextField
                label="Username"
                leftIcon={<User className="h-4 w-4" />}
                required
                minLength={3}
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="username"
              />
              <TextField
                label="Email"
                type="email"
                leftIcon={<Mail className="h-4 w-4" />}
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@domain.com"
              />
            </>
          )}

          <TextField
            label="Mật khẩu"
            type="password"
            leftIcon={<Lock className="h-4 w-4" />}
            required
            minLength={mode === 'register' ? 8 : 1}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="••••••••"
          />

          <Button
            type="submit"
            loading={loading}
            size="lg"
            className="w-full mt-2"
            leftIcon={mode === 'login' ? <LogIn className="h-4 w-4" /> : <UserPlus className="h-4 w-4" />}
          >
            {mode === 'login' ? 'Đăng nhập' : 'Tạo tài khoản'}
          </Button>
        </form>
      </div>
    </div>
  );
}
