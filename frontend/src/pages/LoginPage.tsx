import { useState, useEffect, useRef } from 'react';
import { useAppStore } from '../stores/appStore';
import { User, Lock, AlertCircle, ShieldCheck, Loader2, RefreshCw } from 'lucide-react';

// 与 api.ts 统一使用 VITE_API_URL，避免登录页健康探测与主 API 层地址分裂
const API_BASE = (import.meta.env.VITE_API_URL as string | undefined) || '/api';

/** 健康探测地址：开发环境走 vite 代理，生产环境直连后端监听端口（由主进程注入 PORT） */
function healthUrls(): string[] {
  if (import.meta.env.DEV) return [`${API_BASE}/health`];
  return ['http://localhost:3001/api/health']; // reality-allow: 本机浏览器应用默认后端健康探测地址，可由 VITE_API_URL 覆盖
}

async function pingHealth(): Promise<boolean> {
  for (const url of healthUrls()) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(3000) });
      if (res.ok) return true;
    } catch {
      // try next
    }
  }
  return false;
}

function isNetworkErr(msg: string) {
  return msg.includes('Failed to fetch') || msg.includes('NetworkError') || msg.includes('fetch');
}

export default function LoginPage() {
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [oldPassword, setOldPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  // 仅在登录失败且是网络错误时，才进入"重连中"状态
  const [reconnecting, setReconnecting] = useState(false);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const pendingRef = useRef<{ name: string; password: string } | null>(null);

  const login = useAppStore((s) => s.login);
  const loginLoading = useAppStore((s) => s.loginLoading);
  const loginError = useAppStore((s) => s.loginError);
  const mustChangePassword = useAppStore((s) => s.mustChangePassword);
  const changePassword = useAppStore((s) => s.changePassword);

  const stopPolling = () => {
    if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null; }
  };

  const startReconnect = (pending: { name: string; password: string }) => {
    pendingRef.current = pending;
    setReconnecting(true);
    stopPolling();
    let attempts = 0;
    pollRef.current = setInterval(async () => {
      attempts++;
      const ok = await pingHealth();
      if (ok) {
        stopPolling();
        setReconnecting(false);
        if (pendingRef.current) {
          const { name: n, password: p } = pendingRef.current;
          pendingRef.current = null;
          await login(n, p);
        }
      }
      if (attempts >= 60) { stopPolling(); setReconnecting(false); }
    }, 1500);
  };

  useEffect(() => () => stopPolling(), []);

  // 只有登录失败+网络错误才触发重连
  useEffect(() => {
    if (loginError && isNetworkErr(loginError) && name.trim() && password) {
      startReconnect({ name: name.trim(), password });
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loginError]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !password || reconnecting) return;
    await login(name.trim(), password);
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!oldPassword || !newPassword || !confirmPassword || newPassword !== confirmPassword) return;
    await changePassword(oldPassword, newPassword);
    setOldPassword(''); setNewPassword(''); setConfirmPassword('');
  };

  const showNetworkBanner = reconnecting || (!!loginError && isNetworkErr(loginError));
  const showOtherError = !!loginError && !isNetworkErr(loginError);

  return (
    <div className="min-h-screen flex items-center justify-center bg-[var(--pc-bg)]">
      <div className="w-96 space-y-6">
        {/* 品牌标识 */}
        <div className="text-center space-y-3">
          <div className="w-16 h-16 mx-auto rounded-2xl bg-[var(--pc-accent)] flex items-center justify-center shadow-md">
            <ShieldCheck className="w-8 h-8 text-[var(--pc-text-inverse)]" strokeWidth={2} />
          </div>
          <div>
            <h1 className="text-xl font-bold text-[var(--pc-text-primary)]">PolicyBuddy</h1>
            <p className="text-sm text-[var(--pc-text-muted)] mt-1">AI 驱动的政策校准与材料撰写</p>
          </div>
        </div>

        {!mustChangePassword ? (
          <form onSubmit={handleSubmit} className="bg-[var(--pc-card)] border border-[var(--pc-border)] rounded-xl p-6 space-y-4">
            <div>
              <label className="block text-sm text-[var(--pc-text-muted)] mb-1">用户名</label>
              <div className="relative">
                <User className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--pc-text-subtle)]" />
                <input
                  type="text" value={name} onChange={(e) => setName(e.target.value)}
                  placeholder="请输入用户名" autoFocus
                  className="w-full pl-10 pr-3 py-2 bg-[var(--pc-item)] border border-[var(--pc-border)] rounded-lg text-sm text-[var(--pc-text-primary)] placeholder:text-[var(--pc-text-subtle)] focus:outline-none focus:border-[var(--pc-border-focus)]"
                />
              </div>
            </div>

            <div>
              <label className="block text-sm text-[var(--pc-text-muted)] mb-1">密码</label>
              <div className="relative">
                <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--pc-text-subtle)]" />
                <input
                  type="password" value={password} onChange={(e) => setPassword(e.target.value)}
                  placeholder="请输入密码"
                  className="w-full pl-10 pr-3 py-2 bg-[var(--pc-item)] border border-[var(--pc-border)] rounded-lg text-sm text-[var(--pc-text-primary)] placeholder:text-[var(--pc-text-subtle)] focus:outline-none focus:border-[var(--pc-border-focus)]"
                />
              </div>
            </div>

            {/* 普通错误 */}
            {showOtherError && (
              <div className="flex items-center gap-2 px-3 py-2 bg-red-500/10 border border-red-500/20 rounded-lg">
                <AlertCircle className="w-4 h-4 text-red-500 shrink-0" />
                <span className="text-xs text-red-500">{loginError}</span>
              </div>
            )}

            {/* 网络/重连提示 */}
            {showNetworkBanner && (
              <div className="flex items-center gap-2 px-3 py-2 bg-amber-500/10 border border-amber-500/20 rounded-lg">
                {reconnecting
                  ? <Loader2 className="w-4 h-4 text-amber-500 shrink-0 animate-spin" />
                  : <AlertCircle className="w-4 h-4 text-amber-500 shrink-0" />}
                <span className="text-xs text-amber-600 flex-1">
                  {reconnecting ? '服务重连中，就绪后自动重试…' : '服务暂时无法访问，点击重试'}
                </span>
                {!reconnecting && (
                  <button type="button"
                    onClick={() => startReconnect({ name: name.trim(), password })}
                    className="shrink-0 p-1 rounded hover:bg-amber-500/20 text-amber-500">
                    <RefreshCw className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}

            <button
              type="submit"
              disabled={loginLoading || reconnecting || !name.trim() || !password}
              className="w-full py-2.5 bg-[var(--pc-accent)] hover:bg-[var(--pc-accent)] disabled:opacity-60 text-[var(--pc-text-inverse)] rounded-lg text-sm font-medium transition-colors flex items-center justify-center gap-2"
            >
              {(loginLoading || reconnecting) && <Loader2 className="w-4 h-4 animate-spin" />}
              {reconnecting ? '重连中…' : loginLoading ? '登录中…' : '登录'}
            </button>
          </form>
        ) : (
          <form onSubmit={handleChangePassword} className="bg-[var(--pc-card)] border border-amber-500/30 rounded-xl p-6 space-y-4">
            <div className="text-sm text-amber-500">首次登录必须修改默认密码后才能继续使用。</div>
            <input type="password" value={oldPassword} onChange={(e) => setOldPassword(e.target.value)} placeholder="原密码"
              className="w-full px-3 py-2 bg-[var(--pc-item)] border border-[var(--pc-border)] rounded-lg text-sm text-[var(--pc-text-primary)] focus:outline-none focus:border-[var(--pc-border-focus)]" />
            <input type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} placeholder="新密码（至少10位，含大小写/数字/特殊字符）"
              className="w-full px-3 py-2 bg-[var(--pc-item)] border border-[var(--pc-border)] rounded-lg text-sm text-[var(--pc-text-primary)] focus:outline-none focus:border-[var(--pc-border-focus)]" />
            <input type="password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} placeholder="确认新密码"
              className="w-full px-3 py-2 bg-[var(--pc-item)] border border-[var(--pc-border)] rounded-lg text-sm text-[var(--pc-text-primary)] focus:outline-none focus:border-[var(--pc-border-focus)]" />
            {newPassword && confirmPassword && newPassword !== confirmPassword && (
              <div className="text-xs text-red-500">两次输入的新密码不一致</div>
            )}
            {loginError && <div className="text-xs text-red-500">{loginError}</div>}
            <button type="submit" disabled={!oldPassword || !newPassword || !confirmPassword || newPassword !== confirmPassword}
              className="w-full py-2.5 bg-[var(--pc-accent)] hover:bg-[var(--pc-accent)] disabled:opacity-60 text-[var(--pc-text-inverse)] rounded-lg text-sm font-medium transition-colors">
              确认修改密码
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
