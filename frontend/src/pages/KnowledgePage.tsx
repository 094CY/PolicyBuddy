import { useState, useRef, useEffect } from 'react';
import { useAppStore } from '../stores/appStore';
import Card from '../components/ui/Card';
import Button from '../components/ui/Button';
import Badge from '../components/ui/Badge';
import MarkdownContent from '../components/MarkdownContent';
import {
  Plus,
  Search,
  Trash2,
  FileText,
  Database,
  MapPin,
  X,
  Upload,
  Link,
  Building2,
  FileType,
  Eye,
  Download,
  Globe2,
  Users,
  Lock,
  Table2,
} from 'lucide-react';
import type { PolicyDoc, LocalKnowledge, WorkData, DeptTemplate, DocFormat } from '../types';
import FundLedger from '../components/FundLedger';
import { api } from '../utils/api';

async function uploadKnowledgeFile(file: File): Promise<{ fileName: string; filePath: string }> {
  const result = await api.uploadFile(file, 'knowledge');
  return { fileName: file.name, filePath: result.filePath || '' };
}

type KnowledgeTab = 'policies' | 'local' | 'workdata' | 'dept_template' | 'doc_format';
type ImportMode = 'manual' | 'file' | 'url';
type KnowledgeScope = 'public' | 'dept' | 'personal';

const scopeTabs: { id: KnowledgeScope; label: string; desc: string; icon: React.ElementType }[] = [
  { id: 'public',   label: '公共',  desc: '全员可见，上级下发的政策与公共资产',   icon: Globe2 },
  { id: 'dept',     label: '科室',  desc: '本科室积累，按科室范围呈现',           icon: Users },
  { id: 'personal', label: '个人',  desc: '仅自己可见，个人工作经验与笔记',       icon: Lock },
];

const levelOptions = [
  { value: 'national', label: '国家级', variant: 'danger' as const },
  { value: 'provincial', label: '省级', variant: 'warning' as const },
  { value: 'city', label: '市级', variant: 'info' as const },
  { value: 'county', label: '县级', variant: 'success' as const },
];

const categories = ['all', '项目台账', '日常履职', '补贴发放', '问题台账', '报表数据'];

interface NavItem {
  id: KnowledgeTab;
  label: string;
  icon: React.ElementType;
  desc: string;
  accent: string;
  /** 分组标识：'core' = 政策与规范，'biz' = 业务知识 */
  group: 'core' | 'biz';
}

const navItems: NavItem[] = [
  { id: 'policies',      label: '政策文件', icon: FileText,  desc: '中央及地方政策文件库',       accent: 'text-sky-500',    group: 'core' },
  { id: 'doc_format',    label: '文件规范', icon: FileType,  desc: '公文格式与写作规范',         accent: 'text-purple-500', group: 'core' },
  { id: 'local',         label: '地方知识', icon: MapPin,    desc: '本地标准、惯例与经验',       accent: 'text-emerald-500',group: 'biz'  },
  { id: 'workdata',      label: '工作数据', icon: Database,  desc: '统计数据与工作台账',         accent: 'text-amber-500',  group: 'biz'  },
  { id: 'dept_template', label: '科室模板', icon: Building2, desc: '各科室材料标准模板',         accent: 'text-blue-500',   group: 'biz'  },
];

const groupLabels: Record<'core' | 'biz', string> = {
  core: '政策与规范',
  biz:  '业务知识',
};

export default function KnowledgePage() {
  const [activeTab, setActiveTab] = useState<KnowledgeTab>('policies');
  const [activeScope, setActiveScope] = useState<KnowledgeScope>('personal');
  const [searchQuery, setSearchQuery] = useState('');
  /** 后端 FTS5 全文检索结果（标题 + 正文，跨分类） */
  const [fullText, setFullText] = useState<Array<{ source_type: string; source_id: string; title: string; snippet: string; rank: number }>>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [showAddForm, setShowAddForm] = useState(false);
  const [filterCategory, setFilterCategory] = useState('all');
  const [previewFile, setPreviewFile] = useState<string | null>(null);
  const [workdataSubTab, setWorkdataSubTab] = useState<'stats' | 'fund'>('stats');
  // 完整内容查看
  const [viewItem, setViewItem] = useState<{ title: string; content: string; filePath?: string } | null>(null);

  const policyDocs = useAppStore((s) => s.policyDocs);
  const localKnowledges = useAppStore((s) => s.localKnowledges);
  const workDatas = useAppStore((s) => s.workDatas);
  const addPolicyDoc = useAppStore((s) => s.addPolicyDoc);
  const removePolicyDoc = useAppStore((s) => s.removePolicyDoc);
  const addLocalKnowledge = useAppStore((s) => s.addLocalKnowledge);
  const removeLocalKnowledge = useAppStore((s) => s.removeLocalKnowledge);
  const removeWorkData = useAppStore((s) => s.removeWorkData);

  const deptTemplates = useAppStore((s) => s.deptTemplates) || [];
  const docFormats = useAppStore((s) => s.docFormats) || [];
  const addDeptTemplate = useAppStore((s) => s.addDeptTemplate);
  const removeDeptTemplate = useAppStore((s) => s.removeDeptTemplate);
  const addDocFormat = useAppStore((s) => s.addDocFormat);
  const removeDocFormat = useAppStore((s) => s.removeDocFormat);
  const addWorkData = useAppStore((s) => s.addWorkData);
  const addNotification = useAppStore((s) => s.addNotification);

  // scope 未设置时按来源智能推断：AI对话/材料/任务相关的默认personal，其他默认public
  const inferScope = (scope?: string, source?: string): string => {
    if (scope) return scope;
    const personalSources = ['AI对话', '材料撰写', '历史记录', '任务分析', '政策链分析'];
    if (source && personalSources.some((s) => source.includes(s))) return 'personal';
    return 'public';
  };

  // ── 按维度过滤（确保公共/科室/个人 完全隔离）──
  const scopedPolicyDocs = policyDocs.filter((p) => inferScope(p.scope) === activeScope);
  const scopedLocalKnowledges = localKnowledges.filter((l) => inferScope(l.scope, l.source) === activeScope);
  // 工作数据默认归 public（统计/报表多为对全员开放）；dept_template 默认归 dept；doc_format 默认归 public
  const scopedWorkDatas = workDatas.filter((w) => (w.scope || 'public') === activeScope);
  const scopedDeptTemplates = deptTemplates.filter((t) => (t.scope || 'dept') === activeScope);
  const scopedDocFormats = docFormats.filter((f) => (f.scope || 'public') === activeScope);


  /** 删除必须经过服务端成功响应，失败保持列表不变并明确提示 */
  const notifyFailure = (err: unknown) =>
    addNotification({ title: '删除失败', body: err instanceof Error ? err.message : '未知错误', type: 'error' });
  const handleRemovePolicy = async (id: string) => {
    try { await api.deletePolicyDoc(id); removePolicyDoc(id); } catch (e) { notifyFailure(e); }
  };
  const handleRemoveLocal = async (id: string) => {
    try { await api.deleteKnowledge(id); removeLocalKnowledge(id); } catch (e) { notifyFailure(e); }
  };
  const handleRemoveWorkData = async (id: string) => {
    try { await api.deleteWorkData(id); removeWorkData(id); } catch (e) { notifyFailure(e); }
  };
  const handleRemoveDeptTemplate = async (id: string) => {
    try { await api.deleteDeptTemplate(id); removeDeptTemplate(id); } catch (e) { notifyFailure(e); }
  };
  const handleRemoveDocFormat = async (id: string) => {
    try { await api.deleteDocFormat(id); removeDocFormat(id); } catch (e) { notifyFailure(e); }
  };

  // counts 按当前 scope 过滤，保证左侧数字与右侧内容一致
  const counts: Record<KnowledgeTab, number> = {
    policies: scopedPolicyDocs.length,
    local: scopedLocalKnowledges.length,
    workdata: scopedWorkDatas.length,
    dept_template: scopedDeptTemplates.length,
    doc_format: scopedDocFormats.length,
  };

  const currentNav = navItems.find((n) => n.id === activeTab)!;

  const handleExportCSV = () => {
    const headers = ['年度', '类别', '指标', '数值', '单位', '地区'];
    const rows = workDatas.map((d) => [d.year, d.category, d.indicator, d.value, d.unit, d.region]);
    const csv = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `工作数据_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  /** 输入 >= 2 字即走后端全文检索；防抖 250ms，取消时丢弃过期响应 */
  const isFullTextMode = searchQuery.trim().length >= 2;
  useEffect(() => {
    const q = searchQuery.trim();
    if (q.length < 2) { setFullText([]); setSearchError(''); setSearching(false); return; }
    let cancelled = false;
    setSearching(true);
    const timer = setTimeout(() => {
      api.searchKnowledge(q, 20, undefined, activeScope)
        .then((r) => { if (!cancelled) { setFullText(r.results || []); setSearchError(''); } })
        .catch((e) => { if (!cancelled) { setFullText([]); setSearchError(e instanceof Error ? e.message : String(e)); } })
        .finally(() => { if (!cancelled) setSearching(false); });
    }, 250);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [searchQuery]);

  // 当前 scope 下的总条目数（用于 Hero 区域显示）
  const totalCount = Object.values(counts).reduce((a, b) => a + b, 0);

  return (
    <div className="flex flex-col h-full min-h-0 bg-[var(--pc-bg)]">
      {/* ═══════════════ 顶部：一行式工具栏 ═══════════════
          参考主流知识库：面包屑 + 范围切换 + 搜索；不用大 Hero 图标与硬分割线，纵向空间留给内容。 */}
      <div className="shrink-0 px-6 pt-5 pb-2">
        <div className="flex items-center justify-between gap-4 flex-wrap">
          {/* 左：当前集合只在顶部出现一次 */}
          <div className="flex items-center gap-2.5 min-w-0">
            <h1 className="text-[16px] font-semibold text-[var(--pc-text-primary)] shrink-0">知识库</h1>
            <span className="text-[var(--pc-border-focus)] shrink-0">/</span>
            <span className="text-[13px] text-[var(--pc-text-secondary)] truncate">{currentNav.label}</span>
            <span className="text-[11px] tabular-nums px-1.5 py-0.5 rounded-md bg-[var(--pc-item)] text-[var(--pc-text-subtle)] shrink-0">
              {counts[activeTab]}
            </span>
          </div>

          {/* 右：范围分段 + 搜索 */}
          <div className="flex items-center gap-2 shrink-0">
            <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-[var(--pc-item)]">
              {scopeTabs.map((s) => {
                const ScopeIcon = s.icon;
                const isActive = activeScope === s.id;
                return (
                  <button
                    key={s.id}
                    onClick={() => setActiveScope(s.id)}
                    title={s.desc}
                    className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-[12px] font-medium transition-colors ${
                      isActive
                        ? 'bg-[var(--pc-card)] text-[var(--pc-text-primary)] shadow-sm'
                        : 'text-[var(--pc-text-subtle)] hover:text-[var(--pc-text-primary)]'
                    }`}
                  >
                    <ScopeIcon className="w-3.5 h-3.5" />{s.label}
                  </button>
                );
              })}
            </div>
            <div className="relative w-[240px] max-w-[30vw]">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--pc-text-subtle)]" />
              <input
                type="text"
                placeholder="搜索全部知识（标题 + 正文，≥2 字）..."
                className="w-full pl-9 pr-3 py-2 bg-[var(--pc-item)] border border-[var(--pc-border)] rounded-lg text-[13px] text-[var(--pc-text-primary)] placeholder:text-[var(--pc-text-subtle)] focus:outline-none focus:border-[var(--pc-border-focus)] transition-colors"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>
          </div>
        </div>
        <p className="mt-2 text-[11.5px] text-[var(--pc-text-subtle)] truncate">
          {scopeTabs.find(s => s.id === activeScope)?.desc} · 共 <span className="tabular-nums">{totalCount}</span> 条 · 作为 AI 分析与材料生成的知识源
        </p>
      </div>

      {/* ═══════════════ 主体：左侧导航 + 右侧内容 ═══════════════ */}
      <div className="flex flex-1 min-h-0">
      {/* ── 左侧集合导航：分组靠留白，不画横线；单项一行，数量常驻 ── */}
      <aside className="w-48 shrink-0 flex flex-col bg-[var(--pc-item)]/40 py-4 px-3 overflow-y-auto scrollbar-thin">
        {(['core', 'biz'] as const).map((groupKey, gi) => {
          const groupItems = navItems.filter((n) => n.group === groupKey);
          return (
            <div key={groupKey} className={gi > 0 ? 'mt-6' : ''}>
              <div className="px-2 pb-2 text-[11px] font-semibold text-[var(--pc-text-subtle)] uppercase tracking-wider">
                {groupLabels[groupKey]}
              </div>
              <div className="space-y-0.5">
                {groupItems.map((item) => {
                  const Icon = item.icon;
                  const isActive = activeTab === item.id;
                  const count = counts[item.id];
                  return (
                    <button
                      key={item.id}
                      onClick={() => { setActiveTab(item.id); setSearchQuery(''); setFilterCategory('all'); }}
                      title={item.desc}
                      className={`group flex items-center gap-2.5 w-full px-2.5 py-2 rounded-lg text-left transition-colors ${
                        isActive
                          ? 'bg-[var(--pc-hover)] text-[var(--pc-text-primary)]'
                          : 'text-[var(--pc-text-secondary)] hover:bg-[var(--pc-hover)]/60'
                      }`}
                    >
                      <Icon className={`w-4 h-4 shrink-0 ${isActive ? item.accent : 'text-[var(--pc-text-subtle)]'}`} />
                      <span className={`flex-1 min-w-0 truncate text-[12.5px] ${isActive ? 'font-medium' : ''}`}>{item.label}</span>
                      <span className="text-[11px] tabular-nums shrink-0 text-[var(--pc-text-subtle)]">{count}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </aside>

      {/* ── 右侧内容区 ── */}
      <main className="flex-1 flex flex-col min-w-0 min-h-0 bg-[var(--pc-bg)] px-6 py-5">
        {/* 内容区工具行：集合名已在顶部面包屑与左侧导航表达，这里只给说明和操作，不再重复标题 */}
        <div className="flex items-center justify-between gap-4 mb-3 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-[12px] text-[var(--pc-text-subtle)] truncate">
              {isFullTextMode ? '跨分类全文检索（标题 + 正文）' : currentNav.desc}
            </span>
            <span className="text-[11px] text-[var(--pc-text-subtle)] shrink-0">
              · {scopeTabs.find(s => s.id === activeScope)?.label}范围
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* 分类筛选（仅工作数据） */}
            {activeTab === 'workdata' && (
              <div className="flex items-center gap-0.5 mr-1 p-0.5 rounded-lg bg-[var(--pc-item)] border border-[var(--pc-border)]">
                {categories.map((cat) => (
                  <button
                    key={cat}
                    onClick={() => setFilterCategory(cat)}
                    className={`px-2 py-1 rounded-md text-[11px] transition-colors ${
                      filterCategory === cat
                        ? 'bg-[var(--pc-card)] text-[var(--pc-text-primary)] font-medium shadow-sm'
                        : 'text-[var(--pc-text-subtle)] hover:text-[var(--pc-text-primary)]'
                    }`}
                  >
                    {cat === 'all' ? '全部' : cat}
                  </button>
                ))}
              </div>
            )}

            {activeTab === 'workdata' && (
              <Button variant="secondary" size="sm" onClick={handleExportCSV}>
                <Download className="w-3.5 h-3.5" />
                导出
              </Button>
            )}

            {/* 空状态时空间已经有醒目的「立即添加」CTA，这里隐藏右上角按钮避免双入口；
                有数据时才显示"新增"按钮。工作数据例外（始终显示，因有子标签和导出场景）。 */}
            {!isFullTextMode && (counts[activeTab] > 0 || activeTab === 'workdata') && (
              <Button size="sm" onClick={() => setShowAddForm(true)}>
                <Plus className="w-3.5 h-3.5" />
                新增
              </Button>
            )}
          </div>
        </div>

        {/* 内容区域：搜索时展示后端全文检索结果，否则按分类浏览 */}
        <div className="flex-1 overflow-y-auto min-h-0 scrollbar-thin">
          {isFullTextMode ? (
            <FullTextResults
              results={fullText}
              loading={searching}
              error={searchError}
              query={searchQuery.trim()}
              onLocate={(sourceType) => {
                const target: KnowledgeTab = sourceType === 'policy' ? 'policies'
                  : sourceType === 'local' ? 'local'
                  : sourceType === 'doc_format' ? 'doc_format'
                  : sourceType === 'work_data' ? 'workdata' : 'dept_template';
                setActiveTab(target);
                setSearchQuery('');
                setFilterCategory('all');
              }}
            />
          ) : (
          <>
          {activeTab === 'policies' && (
            <PolicyList
              items={scopedPolicyDocs}
              searchQuery={searchQuery}
              onRemove={handleRemovePolicy}
              onPreview={setPreviewFile}
              onView={(item) => setViewItem({ title: item.title, content: item.content || '', filePath: item.filePath })}
              onAdd={() => setShowAddForm(true)}
            />
          )}
          {activeTab === 'local' && (
            <LocalKnowledgeList
              items={scopedLocalKnowledges}
              searchQuery={searchQuery}
              onRemove={handleRemoveLocal}
              onPreview={setPreviewFile}
              onView={(item) => setViewItem({ title: item.title, content: item.content, filePath: item.filePath })}
              onAdd={() => setShowAddForm(true)}
            />
          )}
          {activeTab === 'workdata' && (
            <div className="space-y-4">
              {/* 工作数据子标签 */}
              <div className="flex gap-1 p-1 bg-[var(--pc-item)] rounded-lg border border-[var(--pc-border)] w-fit">
                {[
                  { id: 'stats', label: '统计台账' },
                  { id: 'fund', label: '资金台账' },
                ].map((sub) => (
                  <button
                    key={sub.id}
                    onClick={() => setWorkdataSubTab(sub.id as 'stats' | 'fund')}
                    className={`px-3 py-1.5 rounded-md text-[12px] font-medium transition-colors ${
                      workdataSubTab === sub.id
                        ? 'bg-[var(--pc-card)] text-[var(--pc-accent)] shadow-sm'
                        : 'text-[var(--pc-text-subtle)] hover:text-[var(--pc-text-primary)]'
                    }`}
                  >
                    {sub.label}
                  </button>
                ))}
              </div>
              {workdataSubTab === 'stats' ? (
                <WorkDataTable
                  items={scopedWorkDatas}
                  searchQuery={searchQuery}
                  filterCategory={filterCategory}
                  onRemove={handleRemoveWorkData}
                />
              ) : (
                <FundLedger />
              )}
            </div>
          )}
          {activeTab === 'dept_template' && (
            <DeptTemplateList
              items={scopedDeptTemplates}
              searchQuery={searchQuery}
              onRemove={handleRemoveDeptTemplate}
              onAdd={() => setShowAddForm(true)}
            />
          )}
          {activeTab === 'doc_format' && (
            <DocFormatList
              items={scopedDocFormats}
              searchQuery={searchQuery}
              onRemove={handleRemoveDocFormat}
              onAdd={() => setShowAddForm(true)}
            />
          )}
          </>
          )}
        </div>
      </main>

      {/* 新增对话框 */}
      {showAddForm && (
        <AddDialog
          tab={activeTab}
          scope={activeScope}
          onClose={() => setShowAddForm(false)}
          onAddPolicy={addPolicyDoc}
          onAddLocal={addLocalKnowledge}
          onAddDeptTemplate={addDeptTemplate}
          onAddDocFormat={addDocFormat}
          onAddWorkData={addWorkData}
        />
      )}

      {/* 文件预览模态框 */}
      {previewFile && (
        <PreviewModal filePath={previewFile} onClose={() => setPreviewFile(null)} />
      )}

      {/* 完整内容查看模态框 */}
      {viewItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70" onClick={() => setViewItem(null)}>
          <div className="relative w-11/12 max-w-3xl max-h-[85vh] bg-[var(--pc-card)] border border-[var(--pc-border)] rounded-xl flex flex-col" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between px-5 py-3 border-b border-[var(--pc-border)] shrink-0">
              <span className="text-[14px] font-semibold text-[var(--pc-text-primary)] truncate flex-1">{viewItem.title}</span>
              <div className="flex items-center gap-2 ml-3">
                {viewItem.filePath && (
                  <button
                    onClick={() => setPreviewFile(viewItem.filePath!)}
                    className="flex items-center gap-1 px-2.5 py-1.5 rounded-md text-[11px] text-[var(--pc-accent)] hover:bg-[var(--pc-accent-soft)] border border-[var(--pc-accent)]/30 transition-colors"
                  >
                    <Eye className="w-3 h-3" /> 打开原文件
                  </button>
                )}
                <button onClick={() => setViewItem(null)} className="p-1.5 rounded-md hover:bg-[var(--pc-hover)] text-[var(--pc-text-subtle)]">
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-y-auto p-5 scrollbar-none">
              <div className="prose prose-sm max-w-none text-[var(--pc-text-primary)]">
                {viewItem.content
                  ? <MarkdownContent text={viewItem.content} />
                  : <span className="text-[var(--pc-text-subtle)] italic">（暂无文本内容，请打开原文件查看）</span>
                }
              </div>
            </div>
          </div>
        </div>
      )}
      </div>{/* 主体布局结束 */}
    </div>
  );
}

/* ─────────────────────────────────────────────
   列表子组件（优化样式）
   ───────────────────────────────────────────── */
function PolicyList({ items, searchQuery, onRemove, onPreview, onView, onAdd }: { items: PolicyDoc[]; searchQuery: string; onRemove: (id: string) => void; onPreview?: (filePath: string) => void; onView?: (item: PolicyDoc) => void; onAdd?: () => void }) {
  // 后端返回的 tags 必须是数组；历史脏数据可能是 JSON 字符串或 NULL，这里一律兜底
  const tagsOf = (p: PolicyDoc): string[] => Array.isArray(p.tags) ? p.tags : [];
  const filtered = items.filter((p) =>
    !searchQuery || (p.title || '').includes(searchQuery) || tagsOf(p).some((t) => t.includes(searchQuery)) || (p.source || '').includes(searchQuery)
  );
  return (
    <div className="grid grid-cols-1 gap-2">
      {filtered.length === 0 ? (
        <EmptyState icon={FileText} text="暂无政策文件" sub="上传 PDF/Word 文件，或手动录入名称、级别、发布机构等元数据" onAdd={onAdd} />
      ) : filtered.map((p) => {
        const lvl = levelOptions.find((l) => l.value === p.level);
        return (
          <div key={p.id} onClick={() => onView?.(p)} className="group bg-[var(--pc-card)] border border-[var(--pc-border)] rounded-xl px-4 py-3 pc-shadow hover:border-[var(--pc-border-focus)] hover:-translate-y-px transition-all cursor-pointer">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3 min-w-0 flex-1">
                <div className="mt-0.5 w-8 h-8 rounded-lg bg-sky-500/10 flex items-center justify-center shrink-0">
                  <FileText className="w-4 h-4 text-sky-500" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-medium text-[var(--pc-text-primary)] truncate">{p.title}</p>
                  <div className="flex items-center gap-1.5 mt-1.5 flex-wrap">
                    {lvl && <Badge variant={lvl.variant}>{lvl.label}</Badge>}
                    <Badge variant="info">{p.category}</Badge>
                    <span className="text-[11.5px] text-[var(--pc-text-subtle)]">{p.source}</span>
                    <span className="text-[11.5px] text-[var(--pc-text-muted)]">· {p.issueDate}</span>
                  </div>
                  {tagsOf(p).length > 0 && (
                    <div className="flex items-center gap-1 mt-1.5 flex-wrap">
                      {tagsOf(p).map((t) => (
                        <span key={t} className="text-[11.5px] px-1.5 py-0.5 bg-[var(--pc-item)] border border-[var(--pc-border)] rounded-md text-[var(--pc-text-subtle)]">{t}</span>
                      ))}
                    </div>
                  )}
                </div>
              </div>
              <div className="flex items-center shrink-0 opacity-0 group-hover:opacity-100 transition-opacity" onClick={(e) => e.stopPropagation()}>
                {p.filePath && onPreview && (
                  <button
                    onClick={() => onPreview(p.filePath!)}
                    className="p-1.5 rounded-lg hover:bg-[var(--pc-hover)] text-[var(--pc-text-subtle)] hover:text-[var(--pc-text-primary)] transition-colors"
                    title="预览文件"
                  >
                    <Eye className="w-3.5 h-3.5" />
                  </button>
                )}
                <button
                  onClick={() => onRemove(p.id)}
                  className="p-1.5 rounded-lg hover:bg-[var(--pc-danger-soft)] text-[var(--pc-text-subtle)] hover:text-[var(--pc-danger)] transition-colors"
                  title="删除"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function LocalKnowledgeList({ items, searchQuery, onRemove, onPreview, onView, onAdd }: { items: LocalKnowledge[]; searchQuery: string; onRemove: (id: string) => void; onPreview?: (filePath: string) => void; onView?: (item: LocalKnowledge) => void; onAdd?: () => void }) {
  const filtered = items.filter((l) =>
    !searchQuery || l.title.includes(searchQuery) || l.content.includes(searchQuery)
  );
  return (
    <div className="grid grid-cols-1 gap-2">
      {filtered.length === 0 ? (
        <EmptyState icon={MapPin} text="暂无地方知识" sub="沉淀本地政策标准、工作惯例与经验做法，作为 AI 校准本地化输出的依据" onAdd={onAdd} />
      ) : filtered.map((item) => (
        <div key={item.id} onClick={() => onView?.(item)} className="group bg-[var(--pc-card)] border border-[var(--pc-border)] rounded-xl px-4 py-3 pc-shadow hover:border-[var(--pc-border-focus)] hover:-translate-y-px transition-all cursor-pointer">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0 flex-1">
              <div className="mt-0.5 w-8 h-8 rounded-lg bg-[var(--pc-accent-soft)] flex items-center justify-center shrink-0">
                <MapPin className="w-4 h-4 text-[var(--pc-text-primary)]" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-[13px] font-medium text-[var(--pc-text-primary)]">{item.title}</span>
                  <Badge variant="default">{item.category}</Badge>
                  {/* 关键词提炼：从内容提取3-5个核心词 */}
                  {item.content && (() => {
                    const raw = item.content.replace(/[*#\[\]`>_～]/g, '').replace(/\s+/g, ' ').trim();
                    // 提取中文词组：2字以上的实质性词（过滤虚词和停用词）
                    const stopWords = new Set(['的', '了', '和', '是', '在', '有', '对', '为', '与', '以', '及', '或', '但', '而', '也', '都', '可', '将', '该', '其', '这', '那', '通过', '进行', '开展', '加强', '推进', '提升', '实现', '根据', '按照', '结合', '针对']);
                    const matches = raw.match(/[\u4e00-\u9fa5]{2,8}/g) || [];
                    const keywords = matches
                      .filter((w) => !stopWords.has(w))
                      .reduce((acc: string[], w) => (acc.includes(w) ? acc : [...acc, w]), [])
                      .slice(0, 5);
                    return keywords.length > 0 ? (
                      <span className="text-[11px] px-1.5 py-0.5 rounded-md bg-[var(--pc-accent-soft)] text-[var(--pc-accent)] border border-[var(--pc-accent)]/20 max-w-[220px] truncate">
                        {keywords.join(' · ')}
                      </span>
                    ) : null;
                  })()}
                </div>
                <p className="text-[13px] text-[var(--pc-text-secondary)] leading-relaxed mt-1.5 line-clamp-2">{item.content}</p>
                <p className="text-[11.5px] text-[var(--pc-text-subtle)] mt-1.5">来源：{item.source} · 更新于 {item.updatedAt}</p>
              </div>
            </div>
            <div className="flex items-center shrink-0 opacity-0 group-hover:opacity-100 transition-opacity" onClick={(e) => e.stopPropagation()}>
              {item.filePath && onPreview && (
                <button onClick={() => onPreview(item.filePath!)} className="p-1.5 rounded-lg hover:bg-[var(--pc-hover)] text-[var(--pc-text-subtle)] hover:text-[var(--pc-text-primary)] transition-colors" title="预览文件">
                  <Eye className="w-3.5 h-3.5" />
                </button>
              )}
              <button onClick={() => onRemove(item.id)} className="p-1.5 rounded-lg hover:bg-[var(--pc-danger-soft)] text-[var(--pc-text-subtle)] hover:text-[var(--pc-danger)] transition-colors" title="删除">
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

function WorkDataTable({ items, searchQuery, filterCategory, onRemove }: { items: WorkData[]; searchQuery: string; filterCategory: string; onRemove: (id: string) => void }) {
  const filtered = items.filter((w) => {
    const matchSearch = !searchQuery || w.indicator.includes(searchQuery) || w.region.includes(searchQuery);
    const matchCat = filterCategory === 'all' || w.category === filterCategory;
    return matchSearch && matchCat;
  });
  return (
    <Card className="overflow-hidden pc-shadow">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-[11.5px] text-[var(--pc-text-muted)] border-b border-[var(--pc-border)] bg-[var(--pc-item)]">
            <th className="px-4 py-2.5 font-medium">年度</th>
            <th className="px-4 py-2.5 font-medium">类别</th>
            <th className="px-4 py-2.5 font-medium">指标</th>
            <th className="px-4 py-2.5 font-medium text-right">数值</th>
            <th className="px-4 py-2.5 font-medium">地区</th>
            <th className="px-4 py-2.5 font-medium w-10"></th>
          </tr>
        </thead>
        <tbody className="text-[var(--pc-text-secondary)]">
          {filtered.map((d) => (
            <tr key={d.id} className="border-b border-[var(--pc-border)]/50 hover:bg-[var(--pc-hover)]/40 transition-colors">
              <td className="px-4 py-2.5 text-[var(--pc-text-muted)]">{d.year}</td>
              <td className="px-4 py-2.5"><Badge variant="default">{d.category}</Badge></td>
              <td className="px-4 py-2.5 font-medium text-[var(--pc-text-primary)]">{d.indicator}</td>
              <td className="px-4 py-2.5 text-right font-mono text-[var(--pc-text-primary)]">{d.value} <span className="text-[var(--pc-text-muted)] font-sans text-[11px]">{d.unit}</span></td>
              <td className="px-4 py-2.5 text-[var(--pc-text-muted)]">{d.region}</td>
              <td className="px-4 py-2.5 text-right">
                <button onClick={() => onRemove(d.id)} className="p-1.5 rounded-md hover:bg-[var(--pc-danger-soft)] text-[var(--pc-text-subtle)] hover:text-[var(--pc-danger)] transition-colors">
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {filtered.length === 0 && (
        <div className="text-center py-12 text-[var(--pc-text-muted)]">
          <Table2 className="w-10 h-10 mx-auto mb-3 text-[var(--pc-text-subtle)]" />
          <p className="text-sm">暂无匹配数据</p>
          <p className="text-[11px] text-[var(--pc-text-subtle)] mt-1">点击右上角「新增」添加工作数据</p>
        </div>
      )}
    </Card>
  );
}

function DeptTemplateList({ items, searchQuery, onRemove, onAdd }: { items: DeptTemplate[]; searchQuery: string; onRemove: (id: string) => void; onAdd?: () => void }) {
  const filtered = items.filter((t) =>
    !searchQuery || t.dept.includes(searchQuery) || t.docType.includes(searchQuery) || t.template.includes(searchQuery)
  );
  return (
    <div className="grid grid-cols-1 gap-2">
      {filtered.length === 0 ? (
        <EmptyState icon={Building2} text="暂无科室模板" sub="录入各科室材料模板后，AI 生成对应类型材料时将自动套用规范" onAdd={onAdd} />
      ) : filtered.map((t) => (
        <div key={t.id} className="group bg-[var(--pc-card)] border border-[var(--pc-border)] rounded-xl px-4 py-3 hover:border-[var(--pc-border-focus)] hover:shadow-sm transition-all">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0 flex-1">
              <div className="mt-0.5 w-8 h-8 rounded-lg bg-blue-500/10 flex items-center justify-center shrink-0">
                <Building2 className="w-4 h-4 text-blue-500" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-[13px] font-medium text-[var(--pc-text-primary)]">{t.dept}</span>
                  <Badge variant="info">{t.docType}</Badge>
                </div>
                <p className="text-[13px] text-[var(--pc-text-secondary)] leading-relaxed mt-1.5 line-clamp-3">{t.template}</p>
                <p className="text-[11px] text-[var(--pc-text-subtle)] mt-1.5">更新于 {t.updatedAt}</p>
              </div>
            </div>
            <button
              onClick={() => onRemove(t.id)}
              className="shrink-0 p-1.5 rounded-lg hover:bg-[var(--pc-danger-soft)] text-[var(--pc-text-subtle)] hover:text-[var(--pc-danger)] transition-colors opacity-0 group-hover:opacity-100"
              title="删除"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

function DocFormatList({ items, searchQuery, onRemove, onAdd }: { items: DocFormat[]; searchQuery: string; onRemove: (id: string) => void; onAdd?: () => void }) {
  const filtered = items.filter((f) =>
    !searchQuery || f.docType.includes(searchQuery) || f.format.includes(searchQuery) || f.example.includes(searchQuery)
  );
  return (
    <div className="grid grid-cols-1 gap-2">
      {filtered.length === 0 ? (
        <EmptyState icon={FileType} text="暂无文件规范" sub="按文件类型录入格式要求与示例，AI 生成时将自动遵循公文格式" onAdd={onAdd} />
      ) : filtered.map((f) => (
        <div key={f.id} className="group bg-[var(--pc-card)] border border-[var(--pc-border)] rounded-xl px-4 py-3 hover:border-[var(--pc-border-focus)] hover:shadow-sm transition-all">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0 flex-1">
              <div className="mt-0.5 w-8 h-8 rounded-lg bg-purple-500/10 flex items-center justify-center shrink-0">
                <FileType className="w-4 h-4 text-purple-500" />
              </div>
              <div className="min-w-0 flex-1">
                <span className="text-[13px] font-medium text-[var(--pc-text-primary)]">{f.docType}</span>
                <p className="text-[13px] text-[var(--pc-text-secondary)] leading-relaxed mt-1.5">
                  <span className="text-[var(--pc-text-muted)]">格式要求：</span>{f.format}
                </p>
                {f.example && (
                  <p className="text-[12px] text-[var(--pc-text-subtle)] mt-1.5 line-clamp-2">
                    <span className="text-[var(--pc-text-muted)]">示例：</span>{f.example}
                  </p>
                )}
                <p className="text-[11px] text-[var(--pc-text-subtle)] mt-1.5">更新于 {f.updatedAt}</p>
              </div>
            </div>
            <button
              onClick={() => onRemove(f.id)}
              className="shrink-0 p-1.5 rounded-lg hover:bg-[var(--pc-danger-soft)] text-[var(--pc-text-subtle)] hover:text-[var(--pc-danger)] transition-colors opacity-0 group-hover:opacity-100"
              title="删除"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

/* ─────────────────────────────────────
   文件预览模态框
   ───────────────────────────────────── */
function PreviewModal({ filePath, onClose }: { filePath: string; onClose: () => void }) {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [loadError, setLoadError] = useState('');

  useEffect(() => {
    let cancelled = false;
    let created = '';
    api.getUploadBlobUrl(filePath)
      .then((url) => {
        if (cancelled) { URL.revokeObjectURL(url); return; }
        created = url;
        setObjectUrl(url);
      })
      .catch((e) => { if (!cancelled) setLoadError(e instanceof Error ? e.message : '文件读取失败'); });
    return () => { cancelled = true; if (created) URL.revokeObjectURL(created); };
  }, [filePath]);

  const fileUrl = objectUrl || '';
  const ext = filePath.split('.').pop()?.toLowerCase() || '';
  const isPDF = ext === 'pdf';
  const isImage = ['png', 'jpg', 'jpeg', 'gif', 'bmp', 'webp', 'svg'].includes(ext);
  const isMarkdown = ext === 'md' || ext === 'markdown';
  const isText = ['txt', 'text', 'log'].includes(ext);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70" onClick={onClose}>
      <div
        className="relative w-11/12 h-5/6 bg-[var(--pc-card)] border border-[var(--pc-border)] rounded-xl overflow-hidden flex flex-col"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 py-2.5 border-b border-[var(--pc-border)] shrink-0">
          <span className="text-sm text-[var(--pc-text-primary)] truncate">{filePath.split('/').pop()}</span>
          <div className="flex items-center gap-2">
            {objectUrl && (
              <a href={fileUrl} download className="p-1.5 rounded hover:bg-[var(--pc-hover)] text-[var(--pc-text-subtle)] hover:text-[var(--pc-text-primary)] transition-colors" title="下载文件">
                <Download className="w-4 h-4" />
              </a>
            )}
            <button onClick={onClose} className="p-1.5 rounded hover:bg-[var(--pc-hover)] text-[var(--pc-text-muted)]"><X className="w-4 h-4" /></button>
          </div>
        </div>
        <div className="flex-1 overflow-auto">
          {loadError && <div className="p-6 text-center text-sm text-[var(--pc-danger)]">文件读取失败：{loadError}</div>}
          {!objectUrl && !loadError && <div className="p-6 text-center text-sm text-[var(--pc-text-muted)]">正在读取文件…</div>}
          {objectUrl && isPDF && (
            <div className="flex items-center justify-center h-full">
              <div className="text-center">
                <FileText className="w-12 h-12 mx-auto mb-3 text-[var(--pc-danger)]" />
                <p className="text-sm text-[var(--pc-text-muted)] mb-3">PDF 请下载后使用本机阅读器打开</p>
                <a href={fileUrl} download className="inline-block px-4 py-2 bg-[var(--pc-accent)] text-[var(--pc-text-inverse)] rounded-lg text-sm">下载 PDF</a>
              </div>
            </div>
          )}
          {objectUrl && isImage && <div className="flex items-center justify-center h-full p-4"><img src={fileUrl} alt="预览" className="max-w-full max-h-full object-contain" /></div>}
          {objectUrl && (isText || isMarkdown) && <iframe src={fileUrl} className="w-full h-full" title="文本预览" />}
          {objectUrl && !isPDF && !isImage && !isText && !isMarkdown && (
            <div className="flex items-center justify-center h-full">
              <div className="text-center">
                <FileText className="w-12 h-12 mx-auto mb-3 text-[var(--pc-text-subtle)]" />
                <p className="text-sm text-[var(--pc-text-muted)] mb-3">该文件类型不支持在线预览</p>
                <a href={fileUrl} download className="inline-block px-4 py-2 bg-[var(--pc-accent)] text-[var(--pc-text-inverse)] rounded-lg text-sm">下载文件</a>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function EmptyState({ icon: Icon, text, sub, onAdd }: { icon: React.ElementType; text: string; sub: string; onAdd?: () => void }) {
  return (
    <div className="mt-2 rounded-xl border border-dashed border-[var(--pc-border)] bg-[var(--pc-card)]/60 px-6 py-10 flex flex-col items-center text-center">
      <div className="w-12 h-12 rounded-xl bg-[var(--pc-item)] flex items-center justify-center mb-3">
        <Icon className="w-6 h-6 text-[var(--pc-text-subtle)]" strokeWidth={1.6} />
      </div>
      <p className="text-[13.5px] font-semibold text-[var(--pc-text-primary)]">{text}</p>
      <p className="text-[12px] text-[var(--pc-text-subtle)] mt-1.5 max-w-[420px] leading-relaxed">{sub}</p>
      {onAdd && (
        <button
          onClick={onAdd}
          className="mt-4 inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[var(--pc-accent)] text-[var(--pc-text-inverse)] text-[12.5px] font-medium hover:bg-[var(--pc-accent-hover)] transition-colors"
        >
          <Plus className="w-3.5 h-3.5" />
          立即添加
        </button>
      )}
      <p className="mt-3 text-[11px] text-[var(--pc-text-subtle)]">支持上传文件、手动录入或从政务网址导入</p>
    </div>
  );
}

/* ─────────────────────────────────────────────
   统一新增对话框（已去掉行业标准）
   ───────────────────────────────────────────── */
function AddDialog({
  tab, scope, onClose,
  onAddPolicy, onAddLocal,
  onAddDeptTemplate, onAddDocFormat, onAddWorkData,
}: {
  tab: KnowledgeTab;
  scope: KnowledgeScope;
  onClose: () => void;
  onAddPolicy: (doc: PolicyDoc) => void;
  onAddLocal: (item: LocalKnowledge) => void;
  onAddDeptTemplate: (item: DeptTemplate) => void;
  onAddDocFormat: (item: DocFormat) => void;
  onAddWorkData: (item: WorkData) => void;
}) {
  const [mode, setMode] = useState<ImportMode>('manual');
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [url, setUrl] = useState('');
  const [parsing, setParsing] = useState(false);

  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('');
  const [level, setLevel] = useState('');
  const [customLevel, setCustomLevel] = useState('');
  const [issueDate, setIssueDate] = useState('');
  const [source, setSource] = useState('');
  const [tags, setTags] = useState('');
  const [localCategory, setLocalCategory] = useState('地方标准');
  const [content, setContent] = useState('');
  const [dept, setDept] = useState('');
  const [docType, setDocType] = useState('');
  const [template, setTemplate] = useState('');
  const [formatDocType, setFormatDocType] = useState('');
  const [formatText, setFormatText] = useState('');
  const [example, setExample] = useState('');
  const [wdYear, setWdYear] = useState(String(new Date().getFullYear()));
  const [wdCategory, setWdCategory] = useState('项目台账');
  const [wdIndicator, setWdIndicator] = useState('');
  const [wdValue, setWdValue] = useState('');
  const [wdUnit, setWdUnit] = useState('万元');
  const [wdRegion, setWdRegion] = useState('');

  const [urlError, setUrlError] = useState('');

  const handleUrlParse = async () => {
    if (!url.trim()) return;
    setParsing(true);
    setUrlError('');
    try {
      // 只接受真实抓取结果；后端失败时不猜测标题，避免伪造内容入库
      const data = await api.parseWebUrl(url.trim());
      if (data.title) setTitle(data.title);
      if (data.content) setContent(data.content);
    } catch (err) {
      setUrlError(err instanceof Error ? err.message : '网页抓取失败，请检查链接或改用手动录入');
    } finally {
      setParsing(false);
    }
  };

  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const handleSubmit = async () => {
    setUploadError(null);
    const now = new Date().toISOString().slice(0, 10);
    const finalLevel = level === 'custom' ? customLevel.trim() : level;

    try {
      if (mode === 'file' && file) {
        setUploading(true);
        const uploadResult = await uploadKnowledgeFile(file);
        const baseName = file.name.replace(/\.[^/.]+$/, '');

        // 先取真实解析内容再入库，不允许把占位文本当成正文
        const parsed = await api.parseKnowledgeFile(uploadResult.filePath);
        const parsedContent = parsed.content?.trim();
        if (!parsedContent) throw new Error('文件内容为空或无法解析，请确认文件有效后重试');

        if (tab === 'policies') {
          const saved = await api.createPolicyDoc({ title: parsed.title?.trim() || baseName, category: '文件导入', level: finalLevel || '其他', issueDate: now, effectiveDate: now, source: '文件导入', tags: [], content: parsedContent, filePath: uploadResult.filePath, scope }) as { id: string };
          onAddPolicy({ id: saved.id, title: parsed.title?.trim() || baseName, category: '文件导入', level: finalLevel || '其他', issueDate: now, effectiveDate: now, source: '文件导入', tags: [], content: parsedContent, filePath: uploadResult.filePath, scope });
        } else if (tab === 'local') {
          const saved = await api.createKnowledge({ category: '文件导入', title: baseName, content: parsedContent, source: '文件导入', filePath: uploadResult.filePath, scope });
          onAddLocal({ id: saved.id, title: baseName, category: '文件导入', content: parsedContent, source: '文件导入', updatedAt: now, filePath: uploadResult.filePath, scope });
        } else if (tab === 'dept_template') {
          const templateContent = parsedContent.slice(0, 2000);
          const saved = await api.createDeptTemplate({ dept: baseName, docType: '文件导入', template: templateContent, scope }) as { id: string };
          onAddDeptTemplate({ id: saved.id, dept: baseName, docType: '文件导入', template: templateContent, updatedAt: now, scope });
        } else if (tab === 'doc_format') {
          const formatContent = parsedContent.slice(0, 2000);
          const saved = await api.createDocFormat({ docType: baseName, format: formatContent, example: '', scope }) as { id: string };
          onAddDocFormat({ id: saved.id, docType: baseName, format: formatContent, example: '', updatedAt: now, scope });
        }
        onClose();
        return;
      }

      if (mode === 'url' && url.trim()) {
        const hostname = (() => { try { return new URL(url).hostname; } catch { return url; } })();
        if (tab === 'policies') {
          const saved = await api.createPolicyDoc({ title: title || hostname, category: 'URL导入', level: finalLevel || '其他', issueDate: now, effectiveDate: now, source: hostname, tags: [], content: content.trim(), scope }) as { id: string };
          onAddPolicy({ id: saved.id, title: title || hostname, category: 'URL导入', level: finalLevel || '其他', issueDate: now, effectiveDate: now, source: hostname, tags: [], content: content.trim(), scope });
        }
        onClose();
        return;
      }

      if (tab === 'policies') {
        if (!title.trim()) return;
        const tagsList = tags.split(/[,，]/).map((t) => t.trim()).filter(Boolean);
        const saved = await api.createPolicyDoc({ title: title.trim(), category: category.trim() || '其他', level, issueDate: issueDate || now, effectiveDate: issueDate || now, source: source.trim() || '未知来源', tags: tagsList, content: content.trim(), scope }) as { id: string };
        onAddPolicy({ id: saved.id, title: title.trim(), category: category.trim() || '其他', level, issueDate: issueDate || now, effectiveDate: issueDate || now, source: source.trim() || '未知来源', tags: tagsList, content: content.trim(), scope });
      } else if (tab === 'local') {
        if (!title.trim() || !content.trim()) return;
        const saved = await api.createKnowledge({ title: title.trim(), category: localCategory, content: content.trim(), source: source.trim() || '未知来源', scope });
        onAddLocal({ id: saved.id, title: title.trim(), category: localCategory, content: content.trim(), source: source.trim() || '未知来源', updatedAt: now, scope });
      } else if (tab === 'workdata') {
        if (!wdIndicator.trim() || !wdValue.trim()) return;
        const saved = await api.createWorkData({ year: wdYear, category: wdCategory, indicator: wdIndicator.trim(), value: wdValue.trim(), unit: wdUnit, region: wdRegion.trim(), scope }) as { id: string };
        onAddWorkData({ id: saved.id, year: Number(wdYear), category: wdCategory, indicator: wdIndicator.trim(), value: Number(wdValue), unit: wdUnit, region: wdRegion.trim(), scope });
      } else if (tab === 'dept_template') {
        if (!dept.trim() || !docType.trim() || !template.trim()) return;
        const saved = await api.createDeptTemplate({ dept: dept.trim(), docType: docType.trim(), template: template.trim(), scope }) as { id: string };
        onAddDeptTemplate({ id: saved.id, dept: dept.trim(), docType: docType.trim(), template: template.trim(), updatedAt: now, scope });
      } else if (tab === 'doc_format') {
        if (!formatDocType.trim() || !formatText.trim()) return;
        const saved = await api.createDocFormat({ docType: formatDocType.trim(), format: formatText.trim(), example: example.trim(), scope }) as { id: string };
        onAddDocFormat({ id: saved.id, docType: formatDocType.trim(), format: formatText.trim(), example: example.trim(), updatedAt: now, scope });
      }
      onClose();
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : '保存失败');
    } finally {
      setUploading(false);
    }
  };

  const canSubmit = () => {
    if (mode === 'file') return tab !== 'workdata' && !!file;
    if (mode === 'url') return tab === 'policies' && !!url.trim() && !parsing;
    if (tab === 'policies') return !!title.trim();
    if (tab === 'local') return !!title.trim() && !!content.trim();
    if (tab === 'workdata') return !!wdYear.trim() && !!wdIndicator.trim() && !!wdValue.trim();
    if (tab === 'dept_template') return !!dept.trim() && !!docType.trim() && !!template.trim();
    if (tab === 'doc_format') return !!formatDocType.trim() && !!formatText.trim();
    return false;
  };

  const tabLabels: Record<KnowledgeTab, string> = {
    policies: '政策文件', local: '地方知识', workdata: '工作数据',
    dept_template: '科室模板', doc_format: '文件规范',
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
      <div className="w-full max-w-lg bg-[var(--pc-card)] border border-[var(--pc-border)] rounded-xl shadow-xl max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between px-6 py-4 border-b border-[var(--pc-border)]">
          <h3 className="text-base font-semibold text-[var(--pc-text-primary)]">新增{tabLabels[tab]}</h3>
          <button onClick={onClose} className="p-1 rounded-md hover:bg-[var(--pc-hover)] text-[var(--pc-text-muted)]"><X className="w-5 h-5" /></button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-4 space-y-4">
          <div className="flex gap-1 bg-[var(--pc-item)] border border-[var(--pc-border)] rounded-lg p-1">
            {[
              { id: 'manual' as ImportMode, label: '手动录入', icon: FileText },
              ...(tab !== 'workdata' ? [{ id: 'file' as ImportMode, label: '文件上传', icon: Upload }] : []),
              ...(tab === 'policies' ? [{ id: 'url' as ImportMode, label: 'URL解析', icon: Link }] : []),
            ].map((m) => {
              const Icon = m.icon;
              return (
                <button
                  key={m.id}
                  onClick={() => setMode(m.id)}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs flex-1 justify-center transition-colors ${mode === m.id ? 'bg-[var(--pc-accent-soft)] text-[var(--pc-text-primary)] font-medium' : 'text-[var(--pc-text-muted)] hover:text-[var(--pc-text-primary)]'}`}
                >
                  <Icon className="w-3.5 h-3.5" />{m.label}
                </button>
              );
            })}
          </div>

          {mode === 'file' && (
            <div className="border-2 border-dashed border-[var(--pc-border-focus)] hover:border-[var(--pc-accent)]/40 rounded-xl p-8 text-center cursor-pointer bg-[var(--pc-item)] transition-colors" onClick={() => fileInputRef.current?.click()}>
              <input ref={fileInputRef} type="file" className="hidden" accept=".pdf,.doc,.docx,.txt,.xlsx,.csv" onChange={(e) => setFile(e.target.files?.[0] || null)} />
              {file ? (
                <div className="flex items-center justify-center gap-2">
                  <FileText className="w-5 h-5 text-[var(--pc-text-primary)]" />
                  <span className="text-sm text-[var(--pc-text-primary)]">{file.name}</span>
                  <button onClick={(e) => { e.stopPropagation(); setFile(null); }} className="p-1 rounded hover:bg-[var(--pc-hover)]"><X className="w-3 h-3 text-[var(--pc-text-subtle)]" /></button>
                </div>
              ) : (
                <>
                  <Upload className="w-8 h-8 text-[var(--pc-text-subtle)] mx-auto mb-2" />
                  <p className="text-sm text-[var(--pc-text-muted)]">点击选择文件或拖放到此处</p>
                  <p className="text-xs text-[var(--pc-text-subtle)] mt-1">支持 PDF、Word、TXT、Excel、CSV</p>
                </>
              )}
            </div>
          )}

          {mode === 'url' && (
            <div className="space-y-3">
              <div className="flex gap-2">
                <input className="flex-1 px-3 py-2 bg-[var(--pc-item)] border border-[var(--pc-border-focus)] rounded-md text-sm text-[var(--pc-text-primary)] focus:outline-none focus:border-[var(--pc-border-focus)]" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://..." />
                <Button size="sm" onClick={handleUrlParse} disabled={!url.trim() || parsing}>{parsing ? '解析中...' : '解析'}</Button>
              </div>
              {title && <div className="px-3 py-2 bg-[var(--pc-item)] border border-[var(--pc-border)] rounded-md text-sm text-[var(--pc-text-primary)]"><span className="text-[var(--pc-text-muted)]">解析标题：</span>{title}</div>}
              {urlError && <div className="px-3 py-2 bg-[var(--pc-danger-soft)] border border-[var(--pc-danger)]/30 rounded-md text-xs text-[var(--pc-danger)]">{urlError}</div>}
              <p className="text-[11px] text-[var(--pc-text-subtle)]">仅支持 https 政务白名单域名；其他站点可由管理员配置 KNOWLEDGE_URL_HOSTS。</p>
            </div>
          )}

          {mode === 'manual' && tab === 'policies' && (
            <div className="space-y-3">
              <div>
                <label className="block text-sm text-[var(--pc-text-muted)] mb-1">文件名称 *</label>
                <input className="w-full px-3 py-2 bg-[var(--pc-item)] border border-[var(--pc-border-focus)] rounded-md text-sm text-[var(--pc-text-primary)] focus:outline-none focus:border-[var(--pc-border-focus)]" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="请输入政策文件名称" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm text-[var(--pc-text-muted)] mb-1">类别</label>
                  <input className="w-full px-3 py-2 bg-[var(--pc-item)] border border-[var(--pc-border-focus)] rounded-md text-sm text-[var(--pc-text-primary)] focus:outline-none focus:border-[var(--pc-border-focus)]" value={category} onChange={(e) => setCategory(e.target.value)} placeholder="如：资金监管、项目管理" />
                </div>
                <div>
                  <label className="block text-sm text-[var(--pc-text-muted)] mb-1">政策级别</label>
                  <input className="w-full px-3 py-2 bg-[var(--pc-item)] border border-[var(--pc-border-focus)] rounded-md text-sm text-[var(--pc-text-primary)] focus:outline-none focus:border-[var(--pc-border-focus)]" value={level === 'custom' ? customLevel : level} onChange={(e) => { if (level !== 'custom') setLevel('custom'); setCustomLevel(e.target.value); }} placeholder="如：省级、市级、县级" />
                  <div className="flex gap-1 mt-1.5 flex-wrap">
                    {levelOptions.map((o) => (
                      <button key={o.value} type="button" onClick={() => { setLevel(o.value); setCustomLevel(''); }} className={`px-2 py-0.5 rounded text-[11px] border transition-colors ${level === o.value ? 'bg-[var(--pc-accent-soft)] border-[var(--pc-border)] text-[var(--pc-text-primary)]' : 'bg-transparent border-[var(--pc-border)] text-[var(--pc-text-subtle)] hover:border-[var(--pc-border)]'}`}>{o.label}</button>
                    ))}
                    <button type="button" onClick={() => { setLevel('custom'); setCustomLevel(''); }} className={`px-2 py-0.5 rounded text-[11px] border transition-colors ${level === 'custom' && customLevel ? 'bg-[var(--pc-accent-soft)] border-[var(--pc-border)] text-[var(--pc-text-primary)]' : 'bg-transparent border-[var(--pc-border)] text-[var(--pc-text-subtle)] hover:border-[var(--pc-border)]'}`}>自定义</button>
                  </div>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div><label className="block text-sm text-[var(--pc-text-muted)] mb-1">发布日期</label><input type="date" className="w-full px-3 py-2 bg-[var(--pc-item)] border border-[var(--pc-border-focus)] rounded-md text-sm text-[var(--pc-text-primary)] focus:outline-none focus:border-[var(--pc-border-focus)]" value={issueDate} onChange={(e) => setIssueDate(e.target.value)} /></div>
                <div><label className="block text-sm text-[var(--pc-text-muted)] mb-1">发布机构</label><input className="w-full px-3 py-2 bg-[var(--pc-item)] border border-[var(--pc-border-focus)] rounded-md text-sm text-[var(--pc-text-primary)] focus:outline-none focus:border-[var(--pc-border-focus)]" value={source} onChange={(e) => setSource(e.target.value)} placeholder="如：省农业农村厅" /></div>
              </div>
              <div>
                <label className="block text-sm text-[var(--pc-text-muted)] mb-1">标签（逗号分隔）</label>
                <input className="w-full px-3 py-2 bg-[var(--pc-item)] border border-[var(--pc-border-focus)] rounded-md text-sm text-[var(--pc-text-primary)] focus:outline-none focus:border-[var(--pc-border-focus)]" value={tags} onChange={(e) => setTags(e.target.value)} placeholder="如：衔接资金, 乡村振兴" />
              </div>
            </div>
          )}

          {mode === 'manual' && tab === 'local' && (
            <div className="space-y-3">
              <div><label className="block text-sm text-[var(--pc-text-muted)] mb-1">标题 *</label><input className="w-full px-3 py-2 bg-[var(--pc-item)] border border-[var(--pc-border-focus)] rounded-md text-sm text-[var(--pc-text-primary)] focus:outline-none focus:border-[var(--pc-border-focus)]" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="请输入标题" /></div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm text-[var(--pc-text-muted)] mb-1">类别</label>
                  <select className="w-full px-3 py-2 bg-[var(--pc-item)] border border-[var(--pc-border-focus)] rounded-md text-sm text-[var(--pc-text-primary)] focus:outline-none focus:border-[var(--pc-border-focus)]" value={localCategory} onChange={(e) => setLocalCategory(e.target.value)}>
                    <option value="地方标准">地方标准</option>
                    <option value="工作惯例">工作惯例</option>
                    <option value="经验做法">经验做法</option>
                    <option value="注意事项">注意事项</option>
                    <option value="其他">其他</option>
                  </select>
                </div>
                <div><label className="block text-sm text-[var(--pc-text-muted)] mb-1">来源</label><input className="w-full px-3 py-2 bg-[var(--pc-item)] border border-[var(--pc-border-focus)] rounded-md text-sm text-[var(--pc-text-primary)] focus:outline-none focus:border-[var(--pc-border-focus)]" value={source} onChange={(e) => setSource(e.target.value)} placeholder="如：县农业农村局" /></div>
              </div>
              <div><label className="block text-sm text-[var(--pc-text-muted)] mb-1">内容 *</label><textarea className="w-full h-24 px-3 py-2 bg-[var(--pc-item)] border border-[var(--pc-border-focus)] rounded-md text-sm text-[var(--pc-text-primary)] focus:outline-none focus:border-[var(--pc-border-focus)] resize-none" value={content} onChange={(e) => setContent(e.target.value)} placeholder="请输入知识内容" /></div>
            </div>
          )}

          {mode === 'manual' && tab === 'workdata' && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div><label className="block text-sm text-[var(--pc-text-muted)] mb-1">年度 *</label><input className="w-full px-3 py-2 bg-[var(--pc-item)] border border-[var(--pc-border-focus)] rounded-md text-sm text-[var(--pc-text-primary)] focus:outline-none" value={wdYear} onChange={(e) => setWdYear(e.target.value)} placeholder="2026" /></div>
                <div><label className="block text-sm text-[var(--pc-text-muted)] mb-1">类别</label>
                  <select className="w-full px-3 py-2 bg-[var(--pc-item)] border border-[var(--pc-border-focus)] rounded-md text-sm text-[var(--pc-text-primary)] focus:outline-none" value={wdCategory} onChange={(e) => setWdCategory(e.target.value)}>
                    {categories.filter((c) => c !== 'all').map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                </div>
              </div>
              <div><label className="block text-sm text-[var(--pc-text-muted)] mb-1">指标名称 *</label><input className="w-full px-3 py-2 bg-[var(--pc-item)] border border-[var(--pc-border-focus)] rounded-md text-sm text-[var(--pc-text-primary)] focus:outline-none" value={wdIndicator} onChange={(e) => setWdIndicator(e.target.value)} placeholder="如：高标准农田建设面积" /></div>
              <div className="grid grid-cols-3 gap-3">
                <div><label className="block text-sm text-[var(--pc-text-muted)] mb-1">数值 *</label><input className="w-full px-3 py-2 bg-[var(--pc-item)] border border-[var(--pc-border-focus)] rounded-md text-sm text-[var(--pc-text-primary)] focus:outline-none" value={wdValue} onChange={(e) => setWdValue(e.target.value)} placeholder="120" /></div>
                <div><label className="block text-sm text-[var(--pc-text-muted)] mb-1">单位</label><input className="w-full px-3 py-2 bg-[var(--pc-item)] border border-[var(--pc-border-focus)] rounded-md text-sm text-[var(--pc-text-primary)] focus:outline-none" value={wdUnit} onChange={(e) => setWdUnit(e.target.value)} placeholder="万元" /></div>
                <div><label className="block text-sm text-[var(--pc-text-muted)] mb-1">地区</label><input className="w-full px-3 py-2 bg-[var(--pc-item)] border border-[var(--pc-border-focus)] rounded-md text-sm text-[var(--pc-text-primary)] focus:outline-none" value={wdRegion} onChange={(e) => setWdRegion(e.target.value)} placeholder="如：某县" /></div>
              </div>
            </div>
          )}

          {mode === 'manual' && tab === 'dept_template' && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div><label className="block text-sm text-[var(--pc-text-muted)] mb-1">科室/部门 *</label><input className="w-full px-3 py-2 bg-[var(--pc-item)] border border-[var(--pc-border-focus)] rounded-md text-sm text-[var(--pc-text-primary)] focus:outline-none focus:border-[var(--pc-border-focus)]" value={dept} onChange={(e) => setDept(e.target.value)} placeholder="如：项目管理科" /></div>
                <div><label className="block text-sm text-[var(--pc-text-muted)] mb-1">材料类型 *</label><input className="w-full px-3 py-2 bg-[var(--pc-item)] border border-[var(--pc-border-focus)] rounded-md text-sm text-[var(--pc-text-primary)] focus:outline-none focus:border-[var(--pc-border-focus)]" value={docType} onChange={(e) => setDocType(e.target.value)} placeholder="如：工作总结、项目申报" /></div>
              </div>
              <div><label className="block text-sm text-[var(--pc-text-muted)] mb-1">模板内容/格式要求 *</label><textarea className="w-full h-32 px-3 py-2 bg-[var(--pc-item)] border border-[var(--pc-border-focus)] rounded-md text-sm text-[var(--pc-text-primary)] focus:outline-none focus:border-[var(--pc-border-focus)] resize-none" value={template} onChange={(e) => setTemplate(e.target.value)} placeholder="请输入该科室该类型材料的标准模板或格式要求..." /></div>
              <p className="text-xs text-[var(--pc-text-subtle)]">生成该科室材料时，将自动引用此模板，确保输出符合科室规范。</p>
            </div>
          )}

          {mode === 'manual' && tab === 'doc_format' && (
            <div className="space-y-3">
              <div><label className="block text-sm text-[var(--pc-text-muted)] mb-1">文件类型 *</label><input className="w-full px-3 py-2 bg-[var(--pc-item)] border border-[var(--pc-border-focus)] rounded-md text-sm text-[var(--pc-text-primary)] focus:outline-none focus:border-[var(--pc-border-focus)]" value={formatDocType} onChange={(e) => setFormatDocType(e.target.value)} placeholder="如：通知、报告、请示、批复" /></div>
              <div><label className="block text-sm text-[var(--pc-text-muted)] mb-1">格式要求 *</label><textarea className="w-full h-24 px-3 py-2 bg-[var(--pc-item)] border border-[var(--pc-border-focus)] rounded-md text-sm text-[var(--pc-text-primary)] focus:outline-none focus:border-[var(--pc-border-focus)] resize-none" value={formatText} onChange={(e) => setFormatText(e.target.value)} placeholder="请输入该类型文件的格式要求，如：标题用二号小标宋，正文用三号仿宋..." /></div>
              <div><label className="block text-sm text-[var(--pc-text-muted)] mb-1">示例片段</label><textarea className="w-full h-20 px-3 py-2 bg-[var(--pc-item)] border border-[var(--pc-border-focus)] rounded-md text-sm text-[var(--pc-text-primary)] focus:outline-none focus:border-[var(--pc-border-focus)] resize-none" value={example} onChange={(e) => setExample(e.target.value)} placeholder="可输入一段符合格式要求的示例文本..." /></div>
            </div>
          )}
        </div>

        {uploadError && (
          <div className="px-6 py-2 bg-red-500/10 border-t border-red-500/20">
            <p className="text-xs text-[var(--pc-danger)]">操作失败：{uploadError}</p>
          </div>
        )}

        <div className="flex justify-end gap-3 px-6 py-4 border-t border-[var(--pc-border)]">
          <Button variant="secondary" onClick={onClose}>取消</Button>
          <Button onClick={handleSubmit} disabled={!canSubmit() || uploading}>{uploading ? '上传中…' : '确认新增'}</Button>
        </div>
      </div>
    </div>
  );
}


/* ─────────────────────────────────────────────
   全文检索结果（后端 FTS5 + 中文 LIKE 兜底）
   snippet 里的 <mark> 来自后端，拆成安全文本片段渲染，绝不 dangerouslySetInnerHTML
   ───────────────────────────────────────────── */
interface FullTextHit {
  source_type: string; source_id: string; title: string; snippet: string; rank: number;
}

const SEARCH_TYPE_LABELS: Record<string, string> = {
  policy: '政策文件', local: '地方知识', dept_template: '科室模板',
  doc_format: '文件规范', industry_standard: '行业标准', work_data: '工作数据',
};

function renderSnippet(raw: string): React.ReactNode[] {
  const parts = raw.split(/(<mark>|<\/mark>)/);
  let hit = false;
  return parts.map((part, i) => {
    if (part === '<mark>') { hit = true; return null; }
    if (part === '</mark>') { hit = false; return null; }
    if (!part) return null;
    return hit
      ? <mark key={i} className="bg-[var(--pc-warning-soft)] text-[var(--pc-text-primary)] rounded px-0.5">{part}</mark>
      : <span key={i}>{part}</span>;
  }).filter(Boolean) as React.ReactNode[];
}

function FullTextResults({
  results, loading, error, query, onLocate,
}: {
  results: FullTextHit[];
  loading: boolean;
  error: string;
  query: string;
  onLocate: (sourceType: string) => void;
}) {
  if (loading) return <div className="py-10 text-center text-[12px] text-[var(--pc-text-subtle)]">正在全文检索…</div>;
  if (error) return <div className="py-10 text-center text-[12px] text-[var(--pc-danger)]">检索失败：{error}</div>;
  if (results.length === 0) {
    return (
      <div className="mt-2 rounded-xl border border-dashed border-[var(--pc-border)] bg-[var(--pc-card)]/60 px-6 py-10 text-center">
        <p className="text-[13.5px] font-semibold text-[var(--pc-text-primary)]">未找到与「{query}」匹配的内容</p>
        <p className="text-[12px] text-[var(--pc-text-subtle)] mt-1.5">检索范围覆盖政策文件、地方知识、科室模板、文件规范、行业标准与工作数据的标题和正文</p>
      </div>
    );
  }
  return (
    <div className="space-y-2">
      <p className="text-[11.5px] text-[var(--pc-text-subtle)]">全文检索结果 · {results.length} 条（点击可定位到对应分类）</p>
      {results.map((r) => (
        <button
          key={`${r.source_type}-${r.source_id}`}
          onClick={() => onLocate(r.source_type)}
          className="w-full text-left px-4 py-3 rounded-xl border border-[var(--pc-border)] bg-[var(--pc-card)] hover:border-[var(--pc-border-focus)] transition-colors"
        >
          <div className="flex items-center gap-2 min-w-0">
            <span className="shrink-0 text-[10px] px-1.5 py-0.5 rounded-md bg-[var(--pc-item)] border border-[var(--pc-border)] text-[var(--pc-text-muted)]">
              {SEARCH_TYPE_LABELS[r.source_type] || r.source_type}
            </span>
            <span className="text-[12.5px] font-medium text-[var(--pc-text-primary)] truncate">{r.title || '（无标题）'}</span>
          </div>
          {r.snippet && (
            <p className="mt-1.5 text-[11.5px] leading-relaxed text-[var(--pc-text-subtle)] line-clamp-2">
              {renderSnippet(r.snippet)}
            </p>
          )}
        </button>
      ))}
    </div>
  );
}
