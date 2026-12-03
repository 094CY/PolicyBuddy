import { useEffect } from 'react';
import { useAppStore } from '../../stores/appStore';
import Sidebar from './Sidebar';
import NotificationToast from './NotificationToast';

interface MainLayoutProps {
  children: React.ReactNode;
}

export default function MainLayout({ children }: MainLayoutProps) {
  const theme = useAppStore((s) => s.settings.theme);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [theme]);

  return (
    <div className="relative flex h-screen bg-[var(--pc-bg)] overflow-hidden">
      {/* macOS 悬浮侧边栏：absolute 定位，悬浮于内容上方，不占主区宽度 */}
      <Sidebar />

      {/* 主区：无顶部工具栏，内容直接铺满 */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0">
        <main className="flex-1 overflow-auto p-5 min-w-0 scrollbar-thin bg-[var(--pc-bg)]">
          {children}
        </main>
      </div>
      {/* 操作反馈：短暂提示，不占顶部栏、不设通知中心 */}
      <NotificationToast />
    </div>
  );
}
