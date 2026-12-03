import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props { children: ReactNode }
interface State { error: Error | null }

/**
 * 全局渲染错误边界。
 * 此前任何页面组件抛错都会清空整个 React 树 → 纯白屏（技能库白屏即此类）。
 * 出错时展示可读的错误信息与恢复动作，而不是一片空白。
 */
export default class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[PolicyBuddy] 页面渲染失败', error, info.componentStack);
  }

  render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--pc-bg)] px-6">
        <div className="max-w-[520px] w-full pc-card pc-shadow rounded-2xl px-6 py-7">
          <h1 className="text-[15px] font-semibold text-[var(--pc-text-primary)]">页面加载出错</h1>
          <p className="mt-2 text-[12.5px] leading-relaxed text-[var(--pc-text-subtle)]">
            界面渲染遇到未处理的异常。可先重新加载；若反复出现，清除本地缓存后再试。错误信息已写入浏览器控制台。
          </p>
          <pre className="mt-3 max-h-[140px] overflow-auto rounded-lg bg-[var(--pc-item)] px-3 py-2 text-[11.5px] text-[var(--pc-danger)] whitespace-pre-wrap break-all">{error.message}</pre>
          <div className="mt-5 flex items-center gap-2">
            <button onClick={() => window.location.reload()}
              className="px-3 py-1.5 rounded-lg text-[12px] bg-[var(--pc-item)] text-[var(--pc-text-primary)] hover:bg-[var(--pc-hover)] transition-colors">
              重新加载
            </button>
            <button onClick={() => { localStorage.removeItem('policy-calibration-store'); window.location.reload(); }}
              className="px-3 py-1.5 rounded-lg text-[12px] border border-[var(--pc-border)] text-[var(--pc-text-subtle)] hover:text-[var(--pc-text-primary)] hover:bg-[var(--pc-hover)] transition-colors">
              清除本地缓存并重载
            </button>
          </div>
        </div>
      </div>
    );
  }
}
