import { useEffect, useState } from 'react';
import { useAppStore } from '../../stores/appStore';
import { CheckCircle2, AlertTriangle, Info, X } from 'lucide-react';

/**
 * 轻量操作反馈：只短暂显示最近一条，几秒后自动消失。
 * 主区不设预警与通知中心，操作成功/失败统一由右下角短提示反馈。
 */
export default function NotificationToast() {
  const notifications = useAppStore((s) => s.notifications);
  const [visibleId, setVisibleId] = useState<string | null>(null);
  // 通知按新→旧插入，取首条才是最近一次操作反馈
  const latest = notifications.length > 0 ? notifications[0] : null;

  useEffect(() => {
    if (!latest) return;
    setVisibleId(latest.id);
    const timer = window.setTimeout(() => setVisibleId(null), 3500);
    return () => window.clearTimeout(timer);
  }, [latest?.id]);

  if (!latest || visibleId !== latest.id) return null;

  const isError = latest.type === 'error';
  const isWarning = latest.type === 'warning';
  const color = isError ? 'var(--pc-danger)' : isWarning ? 'var(--pc-warning)' : 'var(--pc-success)';
  const Icon = isError || isWarning ? AlertTriangle : latest.type === 'success' ? CheckCircle2 : Info;

  return (
    <div className="fixed bottom-5 right-5 z-[90] max-w-[340px] px-4 py-3 rounded-xl border border-[var(--pc-border)] bg-[var(--pc-card)] shadow-xl flex items-start gap-2.5">
      <Icon className="w-4 h-4 shrink-0 mt-0.5" style={{ color }} />
      <div className="min-w-0 flex-1">
        <p className="text-[12.5px] font-medium text-[var(--pc-text-primary)]">{latest.title}</p>
        {latest.body && <p className="mt-0.5 text-[11.5px] leading-relaxed text-[var(--pc-text-subtle)]">{latest.body}</p>}
      </div>
      <button onClick={() => setVisibleId(null)} aria-label="关闭提示"
        className="p-0.5 rounded text-[var(--pc-text-subtle)] hover:text-[var(--pc-text-primary)] hover:bg-[var(--pc-hover)]">
        <X className="w-3 h-3" />
      </button>
    </div>
  );
}
