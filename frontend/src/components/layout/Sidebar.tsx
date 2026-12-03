import { useState, useRef } from 'react';
import { useAppStore } from '../../stores/appStore';
import type { AppPage } from '../../types';
import {
  Plus,
  BookOpen,
  Settings,
  PanelLeftClose,
  Puzzle,
  GitMerge,
  Sun,
  Moon,
} from 'lucide-react';
import TaskRecordsPanel from './TaskRecordsPanel';

interface NavItem { page: AppPage; label: string; icon: React.ElementType }

/* ── 一级导航：完全扁平的单一列表，所有项等距 ──
   用户明确要求：不要分组标签，也不要分组带来的额外留白
   （此前「政策链」与「知识库」之间的大间距就是分组容器造成的）。 */
const navItems: NavItem[] = [
  { page: 'home', label: '新任务', icon: Plus },
  { page: 'chain', label: '政策链', icon: GitMerge },
  { page: 'knowledge', label: '知识库', icon: BookOpen },
  { page: 'skills', label: '技能库', icon: Puzzle },
];

function cn(...classes: (string | false | undefined | null)[]) {
  return classes.filter(Boolean).join(' ');
}

export default function Sidebar() {
  const {
    currentPage, setPage, sidebarCollapsed, toggleSidebar, canAccess,
    activeTaskId, setActiveChatSessionId, setActiveTaskId,
    resetHomeUIState, openSettingsModal, settings, toggleTheme,
  } = useAppStore();
  const isDark = settings.theme === 'dark';
  const [sidebarWidth, setSidebarWidth] = useState(280);
  const isResizing = useRef(false);

  const handleNavClick = (page: AppPage) => {
    setActiveTaskId(null);
    setActiveChatSessionId(null);
    if (page === 'home' || page === 'chain') resetHomeUIState();
    setPage(page);
  };

  /* 拖拽缩放 */
  const startResize = (e: React.MouseEvent) => {
    e.preventDefault();
    isResizing.current = true;
    const startX = e.clientX;
    const startW = sidebarWidth;
    const onMove = (ev: MouseEvent) => {
      if (!isResizing.current) return;
      setSidebarWidth(Math.max(220, Math.min(360, startW + ev.clientX - startX)));
    };
    const onUp = () => {
      isResizing.current = false;
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  };

  return (
    <>
      <aside
        className={cn(
          'absolute left-0 top-0 bottom-0 z-40 flex flex-col rounded-r-[16px] transition-[width] duration-200 shrink-0',
          sidebarCollapsed ? 'w-[52px]' : '',
        )}
        style={{
          ...(sidebarCollapsed ? {} : { width: sidebarWidth }),
          background: 'var(--pc-sidebar-bg)',
          backdropFilter: 'blur(24px) saturate(1.4)',
          WebkitBackdropFilter: 'blur(24px) saturate(1.4)',
          border: '1px solid color-mix(in srgb, var(--pc-border) 65%, transparent)',
          borderLeft: 'none',
          boxShadow: '0 12px 40px rgba(0,0,0,0.10), 0 2px 10px rgba(0,0,0,0.05), 0 0 0 0.5px rgba(0,0,0,0.04)',
        }}
      >
        {/* 品牌 + 折叠 */}
        <div className="px-2.5 pt-3.5 pb-1">
          {!sidebarCollapsed ? (
            <div className="flex items-center justify-between px-1.5 mb-3">
              <span className="text-[13.5px] font-semibold text-[var(--pc-text-primary)] truncate leading-normal tracking-tight">PolicyBuddy</span>
              <div className="flex items-center gap-0.5 shrink-0">
                <button onClick={toggleTheme} title={isDark ? '切换到浅色模式' : '切换到深色模式'}
                  className="p-1 rounded-lg text-[var(--pc-text-subtle)] hover:text-[var(--pc-text-primary)] hover:bg-[var(--pc-hover)] transition-colors">
                  {isDark ? <Sun className="w-[15px] h-[15px]" /> : <Moon className="w-[15px] h-[15px]" />}
                </button>
                <button onClick={toggleSidebar} title="收起"
                  className="p-1 rounded-lg text-[var(--pc-text-subtle)] hover:text-[var(--pc-text-primary)] hover:bg-[var(--pc-hover)] transition-colors">
                  <PanelLeftClose className="w-[15px] h-[15px]" strokeWidth={1.8} />
                </button>
              </div>
            </div>
          ) : (
            /* 折叠态空间有限：只显示展开按钮，主题切换在展开态品牌行 */
            <div className="flex justify-center mb-3">
              <button onClick={toggleSidebar} title="展开"
                className="w-8 h-8 rounded-lg bg-[var(--pc-item)] border border-[var(--pc-border)] flex items-center justify-center hover:bg-[var(--pc-hover)] transition-colors">
                <PanelLeftClose className="w-4 h-4 text-[var(--pc-text-secondary)] rotate-180" strokeWidth={1.8} />
              </button>
            </div>
          )}

          {/* 一级导航：单一列表、等间距，无分组容器与组间留白 */}
          <div className="space-y-0.5">
            {navItems.filter((item) => canAccess(item.page)).map((item) => {
              const Icon = item.icon;
              // 对话模式是「新任务」工作区的第三个 tab，故 currentPage=chat 时高亮新任务；
              // 查看分析任务详情是阅读态，不高亮任何一级菜单。
              const pageMatches = item.page === 'home'
                ? (currentPage === 'home' || currentPage === 'chat')
                : currentPage === item.page;
              const active = pageMatches && !activeTaskId;
              return (
                <button
                  key={item.page}
                  onClick={() => handleNavClick(item.page)}
                  title={sidebarCollapsed ? item.label : undefined}
                  className={cn(
                    'flex items-center gap-2.5 w-full rounded-lg transition-all duration-150',
                    sidebarCollapsed ? 'justify-center px-0 py-2.5' : 'px-2.5 py-[7px]',
                    active
                      ? 'text-[var(--pc-text-primary)] bg-[var(--pc-hover)] font-medium'
                      : 'text-[var(--pc-text-secondary)] hover:bg-[var(--pc-item)] hover:text-[var(--pc-text-primary)]',
                  )}
                >
                  <Icon className={cn('w-[16px] h-[16px] shrink-0', active && 'text-[var(--pc-text-primary)]')} strokeWidth={active ? 2 : 1.7} />
                  {!sidebarCollapsed && <span className="text-[13px] truncate leading-none">{item.label}</span>}
                </button>
              );
            })}
          </div>
        </div>

        {/* 任务记录：常驻左侧栏，统一时间线；与菜单之间不画横线，只用留白分隔 */}
        {!sidebarCollapsed ? (
          <div className="flex-1 min-h-0 mt-5">
            <TaskRecordsPanel />
          </div>
        ) : (
          <div className="flex-1" />
        )}

        {/* 底部：设置 */}
        <div className="px-2.5 py-2">
          <button
            onClick={openSettingsModal}
            title={sidebarCollapsed ? '设置' : undefined}
            className={cn(
              'flex items-center gap-2.5 w-full rounded-lg transition-all duration-150',
              sidebarCollapsed ? 'justify-center px-0 py-2.5' : 'px-2.5 py-[7px]',
              'text-[var(--pc-text-subtle)] hover:text-[var(--pc-text-primary)] hover:bg-[var(--pc-item)]',
            )}
          >
            <Settings className="w-[16px] h-[16px] shrink-0" strokeWidth={1.7} />
            {!sidebarCollapsed && <span className="text-[13px] truncate leading-none font-normal">设置</span>}
          </button>
        </div>

        {!sidebarCollapsed && (
          <div onMouseDown={startResize}
            className="absolute right-0 top-[16px] bottom-[16px] w-1 cursor-col-resize rounded-full hover:bg-[var(--pc-border-focus)]/50 active:bg-[var(--pc-accent)]/40 transition-colors z-10"
            title="拖拽调整宽度" />
        )}
      </aside>

      <div className="shrink-0 transition-[width] duration-200"
        style={{ width: sidebarCollapsed ? 52 : sidebarWidth }} aria-hidden />
    </>
  );
}
