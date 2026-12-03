import { activeUsableModel } from '../../utils/model';
import { useState, useMemo, useEffect, useRef } from 'react';
import { useAppStore } from '../../stores/appStore';
import { api } from '../../utils/api';
import { createPortal } from 'react-dom';
import {
  ChevronDown, ChevronRight, MessageSquare, Search,
  Eye, RotateCcw, Download, BookPlus, PenTool, Trash2, MoreHorizontal,
  CheckCircle2, XCircle, Clock, Loader2, ClipboardList,
} from 'lucide-react';

function relativeDate(raw: string): string {
  if (!raw) return '';
  const d = new Date(raw.includes('T') ? raw : raw.replace(' ', 'T'));
  if (Number.isNaN(d.getTime())) return '';
  const mins = Math.floor((Date.now() - d.getTime()) / 60000);
  if (mins < 1) return '刚刚';
  if (mins < 60) return `${mins}分钟前`;
  if (mins < 1440) return `${Math.floor(mins / 60)}小时前`;
  if (mins < 43200) return `${Math.floor(mins / 1440)}天前`;
  return `${Math.floor(mins / 43200)}个月前`;
}

interface MenuState { id: string; top: number; left: number }

/**
 * 任务记录：常驻左侧栏，统一按时间倒序的时间线，不再区分「分析任务 / 对话记录」子分组。
 * 每行用图标区分类型（任务=状态点，对话=消息图标），标题 + 相对时间 + 行内「更多」。
 * 点击按类型分发：任务进只读详情页，对话进可继续发消息的对话工作台。
 * 重度操作（导出/存知识库/生成材料/重跑/删除）收进行内「更多」菜单，能力不丢失。
 */
export default function TaskRecordsPanel() {
  const {
    tasks, chatSessions, activeTaskId, activeChatSessionId,
    setPage, setHomeUIState, restoreTaskFromBackend, resetHomeUIState, updateTask, removeTask,
    setActiveChatSessionId, setActiveTaskId, removeChatSession, setChatSessions,
    addLocalKnowledge, addNotification,
  } = useAppStore();

  const [rootOpen, setRootOpen] = useState(true);
  /** 行内重命名：id 为时间线条目 id，值实时受控 */
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [query, setQuery] = useState('');
  const [showSearch, setShowSearch] = useState(false);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const q = query.trim().toLowerCase();
  /** 分析任务 + 对话会话合并为一条按时间倒序的时间线 */
  const timeline = useMemo(() => {
    const rows: Array<{ id: string; kind: 'task' | 'chat'; title: string; at: string; date: string; status?: string }> = [
      ...tasks.map((t) => ({ id: t.id, kind: 'task' as const, title: t.fileName, at: t.createdAt, date: relativeDate(t.createdAt), status: t.status })),
      ...chatSessions.map((c) => ({ id: c.id, kind: 'chat' as const, title: c.title, at: c.updatedAt, date: relativeDate(c.updatedAt) })),
    ];
    return rows
      .filter((r) => !q || r.title.toLowerCase().includes(q))
      .sort((a, b) => new Date(b.at.replace(' ', 'T')).getTime() - new Date(a.at.replace(' ', 'T')).getTime());
  }, [tasks, chatSessions, q]);

  const total = tasks.length + chatSessions.length;

  /* 点击外部关闭行内更多菜单 */
  useEffect(() => {
    if (!menu) return;
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenu(null);
    };
    const onScroll = () => setMenu(null);
    document.addEventListener('mousedown', onDown);
    window.addEventListener('resize', onScroll);
    return () => { document.removeEventListener('mousedown', onDown); window.removeEventListener('resize', onScroll); };
  }, [menu]);

  /* 分析中的任务轮询真实状态 */
  useEffect(() => {
    const analyzing = tasks.filter((t) => t.status === 'analyzing');
    if (analyzing.length === 0) return;
    const timer = setInterval(async () => {
      try {
        const fresh = await api.getTaskList() as typeof tasks;
        const byId = new Map(fresh.map((t) => [t.id, t]));
        analyzing.forEach((t) => {
          const remote = byId.get(t.id);
          if (remote && remote.status !== 'analyzing') {
            updateTask(t.id, { status: remote.status, progress: remote.progress, error: remote.error ?? undefined });
          }
        });
      } catch (e) { console.warn('[TaskRecords] 任务状态轮询失败', e); }
    }, 2500);
    return () => clearInterval(timer);
  }, [tasks, updateTask]);

  const openAnalysis = (taskId: string) => {
    // 打开独立只读详情页：先从后端拉权威详情，不触碰新建表单状态
    void restoreTaskFromBackend(taskId);
    setMenu(null);
  };
  const openChat = (id: string) => {
    // 对话记录点开即进对话页，加载历史消息并可立即继续输入
    setActiveTaskId(null);
    setActiveChatSessionId(id);
    setHomeUIState({ activeModule: 'chat' });
    setPage('chat');
    setMenu(null);
  };

  const withBusy = async (id: string, fn: () => Promise<void>) => {
    setBusyId(id); setMenu(null);
    try { await fn(); }
    finally { setBusyId(null); }
  };

  const actionRetry = (taskId: string) => withBusy(taskId, async () => {
    const s = useAppStore.getState();
    const m = activeUsableModel(s.settings);
    try {
      await api.retryTask(taskId, { apiKey: m?.apiKey || '', apiEndpoint: m?.apiEndpoint || '', model: m?.model || '' });
      updateTask(taskId, { status: 'analyzing', progress: 20 });
    } catch (err) {
      addNotification({ title: '重新分析失败', body: err instanceof Error ? err.message : String(err), type: 'error' });
    }
  });

  const actionStoreKnowledge = (taskId: string) => withBusy(taskId, async () => {
    const task = tasks.find((t) => t.id === taskId);
    if (!task) return;
    let content = '';
    if (task.taskType === 'chain' && task.chainData) {
      const cd = task.chainData as Record<string, unknown>;
      content = [`【政策链传导分析】${task.fileName}`,
        cd.chainSummary ? `分析摘要：${cd.chainSummary}` : '',
        cd.riskLevel ? `风险等级：${cd.riskLevel}` : ''].filter(Boolean).join('\n').slice(0, 10000);
    } else if (task.result && !(task.result as { errorCode?: string }).errorCode) {
      content = JSON.stringify(task.result, null, 2).slice(0, 10000);
    }
    if (!content || content === '{}') {
      addNotification({ title: '无可存入内容', body: '该任务暂无分析结果', type: 'error' }); return;
    }
    try {
      const saved = await api.createKnowledge({ category: '分析报告', title: task.fileName, content, source: '任务记录', scope: 'personal' }) as { id?: string };
      addLocalKnowledge({ id: saved?.id || `hist_${task.id}`, category: '分析报告', title: task.fileName, content, source: '任务记录', updatedAt: new Date().toISOString().slice(0, 10), scope: 'personal' });
      addNotification({ title: '已存入知识库', body: `「${task.fileName}」已保存`, type: 'success' });
    } catch (err) {
      addNotification({ title: '存入知识库失败', body: err instanceof Error ? err.message : String(err), type: 'error' });
    }
  });

  const actionGenerateMaterial = () => {
    // 显式「新建材料」动作：脱离记录查看态，才允许出现材料表单
    setActiveTaskId(null);
    resetHomeUIState();
    useAppStore.setState((state) => ({ homeUIState: { ...state.homeUIState, activeModule: 'material', selectedScene: 'M4' } }));
    setPage('home');
    setMenu(null);
  };

  const actionDeleteTask = (taskId: string) => {
    if (!confirm('确认删除该任务记录？')) { setMenu(null); return; }
    removeTask(taskId);
    setMenu(null);
  };

  const actionDeleteChat = async (id: string) => {
    try {
      await api.deleteChatSession(id);
      removeChatSession(id);
      if (activeChatSessionId === id) setActiveChatSessionId(null);
    } catch (err) {
      addNotification({ title: '删除会话失败', body: err instanceof Error ? err.message : String(err), type: 'error' });
    }
    setMenu(null);
  };

  const openMenu = (e: React.MouseEvent<HTMLButtonElement>, id: string) => {
    e.stopPropagation();
    if (menu?.id === id) { setMenu(null); return; }
    const r = e.currentTarget.getBoundingClientRect();
    // 菜单右对齐到按钮右缘并留在侧栏宽度内，避免伸进主内容区
    const left = Math.max(8, Math.min(r.right - 148, window.innerWidth - 156));
    const top = Math.min(r.bottom + 4, window.innerHeight - 240);
    setMenu({ id, top, left });
  };

  const startRename = (id: string, title: string) => {
    setMenu(null);
    setRenamingId(id);
    setRenameValue(title);
  };

  const commitRename = async (rowId: string, kind: 'task' | 'chat') => {
    const name = renameValue.trim().slice(0, 200);
    setRenamingId(null);
    if (!name) return;
    try {
      if (kind === 'task') {
        await api.renameTask(rowId, name);
        updateTask(rowId, { fileName: name });
      } else {
        await api.updateChatSession(rowId, { title: name });
        setChatSessions(chatSessions.map((c) => (c.id === rowId ? { ...c, title: name } : c)));
      }
    } catch (err) {
      addNotification({ title: '重命名失败', body: err instanceof Error ? err.message : String(err), type: 'error' });
    }
  };

  const statusDot = (status: string) => {
    if (status === 'completed') return <CheckCircle2 className="w-3 h-3 text-[var(--pc-success)] shrink-0" />;
    if (status === 'error') return <XCircle className="w-3 h-3 text-[var(--pc-danger)] shrink-0" />;
    if (status === 'analyzing') return <Loader2 className="w-3 h-3 text-[var(--pc-info)] shrink-0 animate-spin" />;
    return <Clock className="w-3 h-3 text-[var(--pc-text-subtle)] shrink-0" />;
  };

  const analysisActions = (t: typeof tasks[number]) => {
    const items: { label: string; icon: React.ElementType; run: () => void; danger?: boolean; disabled?: boolean }[] = [];
    const r = t.result as (typeof t.result & { errorCode?: string }) | undefined;
    const hasRealResult = t.status === 'completed' && !!r && !r.errorCode;
    if (hasRealResult) {
      items.push({ label: '查看结果', icon: Eye, run: () => openAnalysis(t.id) });
      items.push({ label: '导出报告', icon: Download, run: () => {
        void api.downloadReport(t.id, `${t.fileName || '分析报告'}.html`).catch((e) =>
          useAppStore.getState().addNotification({ title: '导出失败', body: e instanceof Error ? e.message : '未知错误', type: 'error' }));
        setMenu(null);
      } });
      items.push({ label: '存入知识库', icon: BookPlus, run: () => void actionStoreKnowledge(t.id) });
      items.push({ label: '生成材料', icon: PenTool, run: () => actionGenerateMaterial() });
    }
    if (t.status === 'error') {
      items.push({ label: '重新分析', icon: RotateCcw, run: () => void actionRetry(t.id) });
    }
    items.push({ label: '删除', icon: Trash2, run: () => actionDeleteTask(t.id), danger: true });
    return items;
  };

  return (
    <div className="flex flex-col min-h-0 h-full">
      {/* 总分组：任务记录(N) */}
      <div className="px-2.5 shrink-0">
        <button
          onClick={() => setRootOpen((v) => !v)}
          aria-expanded={rootOpen}
          className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-[12px] font-medium text-[var(--pc-text-secondary)] hover:text-[var(--pc-text-primary)] hover:bg-[var(--pc-hover)] transition-colors"
        >
          {rootOpen ? <ChevronDown className="w-3.5 h-3.5 shrink-0" /> : <ChevronRight className="w-3.5 h-3.5 shrink-0" />}
          <ClipboardList className="w-3.5 h-3.5 shrink-0 text-[var(--pc-text-subtle)]" />
          <span className="flex-1 text-left">任务记录({total})</span>
          <span
            role="button" tabIndex={0}
            onClick={(e) => { e.stopPropagation(); setShowSearch((v) => !v); }}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.stopPropagation(); setShowSearch((v) => !v); } }}
            title="搜索任务记录"
            className="p-1 rounded-md hover:bg-[var(--pc-item)] text-[var(--pc-text-subtle)] hover:text-[var(--pc-text-primary)]"
          >
            <Search className="w-3.5 h-3.5" />
          </span>
        </button>
      </div>

      {!rootOpen ? <div className="flex-1" /> : (
        <>
          {showSearch && (
            <div className="px-2.5 pb-1.5 shrink-0">
              <div className="relative">
                <Search className="absolute left-2 top-1/2 -translate-y-1/2 w-3 h-3 text-[var(--pc-text-subtle)]" />
                <input
                  autoFocus value={query} onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Escape') { setQuery(''); setShowSearch(false); } }}
                  placeholder="搜索任务记录"
                  className="w-full pl-7 pr-2 py-1.5 bg-[var(--pc-item)] border border-[var(--pc-border)] rounded-md text-[11.5px] text-[var(--pc-text-primary)] placeholder:text-[var(--pc-text-subtle)] focus:outline-none focus:border-[var(--pc-border-focus)]"
                />
              </div>
            </div>
          )}

          <div className="flex-1 min-h-0 overflow-y-auto scrollbar-thin px-2.5 pb-2">
            {timeline.length === 0 ? (
              <p className="px-3 py-2 text-[11px] text-[var(--pc-text-subtle)]">{q ? '无匹配记录' : '暂无任务记录'}</p>
            ) : timeline.map((row) => {
              const isTask = row.kind === 'task';
              const selected = isTask ? activeTaskId === row.id : activeChatSessionId === row.id;
              return (
                <div
                  key={row.id}
                  onClick={() => (isTask ? openAnalysis(row.id) : openChat(row.id))}
                  className={`group flex items-center gap-2 px-2.5 py-1.5 rounded-lg cursor-pointer transition-colors ${
                    selected ? 'bg-[var(--pc-hover)]' : 'hover:bg-[var(--pc-item)]'
                  }`}
                  title={`${isTask ? '分析任务' : '对话'} · ${row.title}`}
                >
                  {isTask
                    ? statusDot(row.status || '')
                    : <MessageSquare className="w-3 h-3 text-[var(--pc-text-subtle)] shrink-0" />}
                  {renamingId === row.id ? (
                    <input
                      autoFocus
                      value={renameValue}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => setRenameValue(e.target.value)}
                      onBlur={() => void commitRename(row.id, row.kind)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') { e.preventDefault(); void commitRename(row.id, row.kind); }
                        if (e.key === 'Escape') { e.preventDefault(); setRenamingId(null); }
                      }}
                      className="flex-1 min-w-0 px-1.5 py-0.5 rounded-md bg-[var(--pc-card)] border border-[var(--pc-accent)]/50 text-[12px] text-[var(--pc-text-primary)] focus:outline-none"
                    />
                  ) : (
                    <span className={`flex-1 min-w-0 truncate text-[12px] ${selected ? 'text-[var(--pc-text-primary)] font-medium' : 'text-[var(--pc-text-secondary)]'}`}>
                      {row.title}
                    </span>
                  )}
                  <span className="shrink-0 w-[52px] text-right text-[10px] text-[var(--pc-text-subtle)] tabular-nums">{row.date}</span>
                  <button
                    onClick={(e) => openMenu(e, row.id)}
                    title="更多操作" aria-label="更多操作"
                    className="shrink-0 w-4 p-0.5 rounded text-[var(--pc-text-subtle)] hover:text-[var(--pc-text-primary)] hover:bg-[var(--pc-hover)] opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity"
                  >
                    {busyId === row.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <MoreHorizontal className="w-3.5 h-3.5" />}
                  </button>
                </div>
              );
            })}
          </div>
        </>
      )}

      {/* 行内「更多」菜单（Portal，不遮挡主区、随侧栏层级） */}
      {menu && createPortal(
        <div
          ref={menuRef}
          className="fixed z-[90] w-[148px] py-1 rounded-lg border border-[var(--pc-border)] bg-[var(--pc-card)] shadow-xl"
          style={{ top: menu.top, left: menu.left }}
          onClick={(e) => e.stopPropagation()}
        >
          {(() => {
            const t = tasks.find((x) => x.id === menu.id);
            const chat = chatSessions.find((x) => x.id === menu.id);
            const title = t?.fileName || chat?.title || '';
            if (!t && !chat) return null;
            return (
              <>
                <button
                  onClick={() => startRename(menu.id, title)}
                  className="w-full flex items-center gap-2 px-3 py-1.5 text-[11.5px] text-[var(--pc-text-primary)] hover:bg-[var(--pc-hover)] transition-colors"
                >
                  <PenTool className="w-3.5 h-3.5 shrink-0" />重命名
                </button>
                {t && analysisActions(t).filter((a) => a.label !== '删除').map((a) => {
                  const Icon = a.icon;
                  return (
                    <button key={a.label} onClick={a.run}
                      className="w-full flex items-center gap-2 px-3 py-1.5 text-[11.5px] text-[var(--pc-text-primary)] hover:bg-[var(--pc-hover)] transition-colors">
                      <Icon className="w-3.5 h-3.5 shrink-0" />{a.label}
                    </button>
                  );
                })}
                <button
                  onClick={() => t ? actionDeleteTask(menu.id) : void actionDeleteChat(menu.id)}
                  className="w-full flex items-center gap-2 px-3 py-1.5 text-[11.5px] text-[var(--pc-danger)] hover:bg-[var(--pc-danger-soft)] transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5 shrink-0" />删除
                </button>
              </>
            );
          })()}
        </div>,
        document.body
      )}
    </div>
  );
}
