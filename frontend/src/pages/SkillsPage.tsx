import { useState, useRef, useEffect, useMemo } from 'react';
import { useAppStore } from '../stores/appStore';
import { api } from '../utils/api';
import type { Skill, SkillTrigger } from '../types';
import JSZip from 'jszip';
import {
  Puzzle,
  Plus,
  Trash2,
  Loader2,
  FileSearch,
  PenTool,
  BookOpen,
  BarChart3,
  Target,
  ClipboardList,
  Newspaper,
  LayoutTemplate,
  Search,
  Upload,
  Download,
  X,
  FileText,
  Sparkles,
  AlertCircle,
  Edit3,
  ToggleLeft,
  ToggleRight,
  Check,
} from 'lucide-react';

// ── 图标映射 ──────────────────────────────────────────────────────
const ICON_MAP: Record<string, React.ElementType> = {
  Target, FileSearch, Search, ClipboardList, Newspaper,
  LayoutTemplate, PenTool, BookOpen, BarChart3,
  Puzzle, Upload, FileText, Sparkles, Edit3,
};

function getIcon(name: string): React.ElementType {
  return ICON_MAP[name] || Puzzle;
}

// ── 分类元信息 ───────────────────────────────────────────────────
const catMeta: Record<string, { label: string; color: string; bg: string; hint: string }> = {
  policy: {
    label: '政策校准',
    color: 'text-sky-500',
    bg: 'bg-sky-500/10',
    hint: '在「新任务 · 政策校准」中使用',
  },
  material: {
    label: '材料撰写',
    color: 'text-amber-500',
    bg: 'bg-amber-500/10',
    hint: '在「新任务 · 材料撰写」中使用',
  },
  general: {
    label: '通用',
    color: 'text-[var(--pc-text-primary)]',
    bg: 'bg-[var(--pc-accent-soft)]',
    hint: '在「对话」技能选择器中使用',
  },
};

/** 历史库中 keywords / contexts 可能是 NULL、裸字符串或 JSON 字符串，统一转字符串数组 */
function asStringArray(v: unknown): string[] {
  if (Array.isArray(v)) return v.filter((x) => x != null).map((x) => (typeof x === 'string' ? x : String(x)));
  if (typeof v === 'string' && v.trim()) {
    return v.split(/[,،、;；\n]+/).map((s) => s.trim()).filter(Boolean);
  }
  return [];
}

/** triggers 只保留结构合法的对象，避免 t.type / t.pattern 访问崩溃 */
function asTriggerArray(v: unknown): SkillTrigger[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((t): t is SkillTrigger => !!t && typeof t === 'object' && typeof (t as SkillTrigger).pattern === 'string')
    .map((t) => ({ ...t, type: (t.type || 'keyword') as SkillTrigger['type'] }));
}

/**
 * 技能列表归一化：后端异常响应（非数组 / null 字段）不得让组件崩溃成白屏。
 * 历史库中 description、category、keywords 等允许为 NULL 或非预期类型，这里统一补默认值。
 */
function normalizeSkills(data: unknown): Skill[] {
  if (!Array.isArray(data)) return [];
  return data
    .filter((item): item is Skill => !!item && typeof item === 'object' && typeof (item as Skill).id === 'string')
    .map((item) => ({
      ...item,
      name: item.name || '未命名技能',
      description: item.description || '',
      category: catMeta[item.category] ? item.category : 'general',
      icon: item.icon || 'Puzzle',
      author: item.author || '',
      active: Boolean(item.active),
      autoActivate: Boolean(item.autoActivate),
      keywords: asStringArray(item.keywords),
      contexts: asStringArray(item.contexts),
      triggers: asTriggerArray(item.triggers),
      mdContent: typeof item.mdContent === 'string' ? item.mdContent : '',
      systemPrompt: typeof item.systemPrompt === 'string' ? item.systemPrompt : '',
      promptPrefix: typeof item.promptPrefix === 'string' ? item.promptPrefix : '',
      priority: typeof item.priority === 'number' ? item.priority : undefined,
    }));
}

/** 可挂载的业务场景，与校准 A-E / 材料 M1-M7 一一对应 */
const SCENE_OPTIONS: Array<{ id: string; label: string }> = [
  { id: 'policy_A', label: '一致性校验' }, { id: 'policy_B', label: '单文件解析' },
  { id: 'policy_C', label: '合规预审' }, { id: 'policy_D', label: '执行清单' },
  { id: 'policy_E', label: '决策简报' },
  { id: 'material_M1', label: '工作总结' }, { id: 'material_M2', label: '项目申报书' },
  { id: 'material_M3', label: '调研报告' }, { id: 'material_M4', label: '整改方案' },
  { id: 'material_M5', label: '请示报告' }, { id: 'material_M6', label: '政策宣传材料' },
  { id: 'material_M7', label: '材料润色' },
];

// ── Markdown 渲染（极简，无外部依赖） ────────────────────────────
function MdPreview({ content }: { content: string }) {
  if (!content) return <p className="text-[12px] text-[var(--pc-text-subtle)] italic">暂无说明文档</p>;

  const lines = content.split('\n');
  const elements: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (line.startsWith('## ')) {
      elements.push(
        <h2 key={i} className="text-[13px] font-semibold text-[var(--pc-text-primary)] mt-3 mb-1.5 border-b border-[var(--pc-border)] pb-1">
          {line.slice(3)}
        </h2>
      );
    } else if (line.startsWith('### ')) {
      elements.push(
        <h3 key={i} className="text-[12px] font-semibold text-[var(--pc-text-primary)] mt-2 mb-1">
          {line.slice(4)}
        </h3>
      );
    } else if (line.startsWith('- ')) {
      elements.push(
        <div key={i} className="flex gap-1.5 text-[12px] text-[var(--pc-text-secondary)] leading-relaxed">
          <span className="mt-1.5 w-1 h-1 rounded-full bg-[var(--pc-text-subtle)] shrink-0" />
          <span>{line.slice(2)}</span>
        </div>
      );
    } else if (line.trim() === '') {
      elements.push(<div key={i} className="h-1" />);
    } else {
      elements.push(
        <p key={i} className="text-[12px] text-[var(--pc-text-secondary)] leading-relaxed">
          {line}
        </p>
      );
    }
    i++;
  }

  return <div className="space-y-0.5">{elements}</div>;
}

// ── 技能详情侧边栏 ───────────────────────────────────────────────
function SkillDetailPanel({
  skill,
  onClose,
  onToggle,
  onDelete,
  onExport,
  onEdit,
}: {
  skill: Skill;
  onClose: () => void;
  onToggle: (skill: Skill) => void;
  onDelete: (skill: Skill) => void;
  onExport: (skill: Skill) => void;
  onEdit: (skill: Skill) => void;
}) {
  const meta = catMeta[skill.category] || catMeta.general;
  const Icon = getIcon(skill.icon);
  // 即便数据绕过列表归一化，这里再做一次兜底，杜绝 xxx.map is not a function
  const keywords = asStringArray(skill.keywords);
  const contexts = asStringArray(skill.contexts);
  const triggers = asTriggerArray(skill.triggers);
  const mdContent = typeof skill.mdContent === 'string' ? skill.mdContent : '';
  const [scenes, setScenes] = useState<string[]>([]);
  const [sceneBusy, setSceneBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api.getSkillScenes(skill.id)
      .then((rows) => { if (!cancelled) setScenes(Array.isArray(rows) ? rows : []); })
      .catch((e) => { if (!cancelled) useAppStore.getState().addNotification({ title: '场景加载失败', body: e instanceof Error ? e.message : '未知错误', type: 'error' }); });
    return () => { cancelled = true; };
  }, [skill.id]);

  const toggleScene = async (sceneType: string) => {
    if (sceneBusy) return;
    setSceneBusy(true);
    const selected = scenes.includes(sceneType);
    try {
      if (selected) await api.unbindSkillScene(skill.id, sceneType);
      else await api.bindSkillScene(skill.id, sceneType);
      setScenes((prev) => selected ? prev.filter((x) => x !== sceneType) : [...prev, sceneType]);
    } catch (e) {
      useAppStore.getState().addNotification({ title: '场景挂载失败', body: e instanceof Error ? e.message : '未知错误', type: 'error' });
    } finally {
      setSceneBusy(false);
    }
  };

  return (
    <div className="flex flex-col h-full border-l border-[var(--pc-border)] bg-[var(--pc-card)]">
      {/* 顶部 */}
      <div className="flex items-start justify-between p-4 border-b border-[var(--pc-border)]">
        <div className="flex items-center gap-3">
          <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${skill.active ? 'bg-[var(--pc-accent)]/15' : 'bg-[var(--pc-item)]'}`}>
            <Icon className={`w-5 h-5 ${skill.active ? 'text-[var(--pc-accent)]' : 'text-[var(--pc-text-subtle)]'}`} />
          </div>
          <div>
            <h3 className="text-[14px] font-semibold text-[var(--pc-text-primary)]">{skill.name}</h3>
            <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
              {meta && (
                <span className={`text-[11px] px-1.5 py-0.5 rounded-md ${meta.bg} ${meta.color} font-medium`}>
                  {meta.label}
                </span>
              )}
              <span className={`text-[11px] px-1.5 py-0.5 rounded-md ${
                skill.source === 'builtin'
                  ? 'bg-purple-500/10 text-purple-500'
                  : skill.source === 'imported'
                  ? 'bg-blue-500/10 text-blue-500'
                  : 'bg-[var(--pc-item)] text-[var(--pc-text-subtle)]'
              }`}>
                {skill.source === 'builtin' ? '内置' : skill.source === 'imported' ? '导入' : '自定义'}
              </span>
              {skill.version && (
                <span className="text-[11px] px-1.5 py-0.5 rounded-md bg-[var(--pc-item)] text-[var(--pc-text-subtle)]">
                  v{skill.version}
                </span>
              )}
              <span className={`text-[11px] px-1.5 py-0.5 rounded-md font-medium ${
                skill.active ? 'bg-[var(--pc-accent-soft)] text-[var(--pc-text-primary)]' : 'bg-[var(--pc-item)] text-[var(--pc-text-subtle)]'
              }`}>
                {skill.active ? '已激活' : '已禁用'}
              </span>
            </div>
          </div>
        </div>
        <button onClick={onClose} className="p-1 rounded-md text-[var(--pc-text-subtle)] hover:bg-[var(--pc-hover)] transition-colors">
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* 内容区域 */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {/* 描述 */}
        {skill.description && (
          <p className="text-[12.5px] text-[var(--pc-text-secondary)] leading-relaxed">{skill.description}</p>
        )}

        {/* 作者 */}
        {skill.author && (
          <div className="text-[11.5px] text-[var(--pc-text-subtle)]">作者：{skill.author}</div>
        )}

        {/* 说明文档 */}
        <div>
          <div className="text-[11.5px] font-medium text-[var(--pc-text-muted)] uppercase tracking-wide mb-2">技能说明</div>
          <div className="bg-[var(--pc-item)] rounded-lg p-3">
            <MdPreview content={mdContent} />
          </div>
        </div>

        {/* 系统提示词预览 */}
        {skill.systemPrompt && (
          <div>
            <div className="text-[11.5px] font-medium text-[var(--pc-text-muted)] uppercase tracking-wide mb-2">系统提示词（注入给 AI）</div>
            <div className="bg-[var(--pc-item)] border border-[var(--pc-border)] rounded-lg p-3 max-h-48 overflow-y-auto">
              <pre className="text-[11.5px] text-[var(--pc-text-secondary)] whitespace-pre-wrap leading-relaxed font-sans">
                {skill.systemPrompt}
              </pre>
            </div>
          </div>
        )}

        {/* 输入前缀预览 */}
        {skill.promptPrefix && (
          <div>
            <div className="text-[11.5px] font-medium text-[var(--pc-text-muted)] uppercase tracking-wide mb-2">输入前缀</div>
            <div className="bg-[var(--pc-item)] border border-[var(--pc-border)] rounded-lg p-3">
              <p className="text-[11.5px] text-[var(--pc-text-secondary)] italic">“{skill.promptPrefix}”</p>
            </div>
          </div>
        )}
        
        {/* ── v3 智能激活配置 ── */}
        {(skill.priority != null || skill.autoActivate || keywords.length > 0 || triggers.length > 0 || contexts.length > 0) && (
          <div>
            <div className="text-[11.5px] font-medium text-[var(--pc-text-muted)] uppercase tracking-wide mb-1">匹配与触发配置</div>
            <p className="text-[10.5px] text-[var(--pc-text-subtle)] mb-2">对话中按关键词与任务类型自动匹配；仅「自动激活」开启的技能参与。</p>
            <div className="bg-[var(--pc-item)] border border-[var(--pc-border)] rounded-lg p-3 space-y-2.5">
              {/* 优先级 */}
              {skill.priority != null && (
                <div className="flex items-center gap-2">
                  <span className="text-[11px] text-[var(--pc-text-subtle)] w-14 shrink-0">优先级</span>
                  <div className="flex-1 h-1.5 rounded-full bg-[var(--pc-border)] overflow-hidden">
                    <div className="h-full rounded-full bg-[var(--pc-accent)]" style={{ width: `${skill.priority}%` }} />
                  </div>
                  <span className="text-[11.5px] text-[var(--pc-text-secondary)] font-mono w-6 text-right">{skill.priority}</span>
                </div>
              )}
        
              {/* 自动激活 */}
              {skill.autoActivate && (
                <div className="flex items-center gap-2">
                  <span className="text-[11px] text-[var(--pc-text-subtle)] w-14 shrink-0">自动激活</span>
                  <span className="inline-flex items-center gap-1 text-[11px] text-emerald-500 font-medium"><Check className="w-3 h-3" />已启用</span>
                </div>
              )}
        
              {/* 触发关键词 */}
              {keywords.length > 0 && (
                <div>
                  <span className="text-[10px] text-[var(--pc-text-subtle)] block mb-1">触发关键词</span>
                  <div className="flex flex-wrap gap-1">
                    {keywords.map((kw, i) => (
                      <span key={i} className="text-[11px] px-1.5 py-0.5 rounded-md bg-sky-500/10 text-sky-500">{kw}</span>
                    ))}
                  </div>
                </div>
              )}
        
              {/* 触发条件 */}
              {triggers.length > 0 && (
                <div>
                  <span className="text-[10px] text-[var(--pc-text-subtle)] block mb-1">触发条件</span>
                  <div className="space-y-1">
                    {triggers.map((t, i) => (
                      <div key={i} className="flex items-center gap-1.5 text-[10px]">
                        <span className={`px-1 py-0.5 rounded ${
                          t.type === 'keyword' ? 'bg-blue-500/10 text-blue-500' :
                          t.type === 'regex' ? 'bg-purple-500/10 text-purple-500' :
                          t.type === 'taskType' ? 'bg-amber-500/10 text-amber-500' :
                          'bg-[var(--pc-item)] text-[var(--pc-text-subtle)]'
                        }`}>{t.type}</span>
                        <span className="text-[var(--pc-text-secondary)] font-mono truncate max-w-[120px]">{t.pattern}</span>
                        {t.weight && <span className="text-[var(--pc-text-subtle)]">w:{t.weight}</span>}
                      </div>
                    ))}
                  </div>
                </div>
              )}
        
              {/* 适用场景 */}
              {contexts.length > 0 && (
                <div>
                  <span className="text-[10px] text-[var(--pc-text-subtle)] block mb-1">适用场景</span>
                  <div className="flex flex-wrap gap-1">
                    {contexts.map((ctx, i) => (
                      <span key={i} className="text-[11px] px-1.5 py-0.5 rounded-md bg-[var(--pc-item)] text-[var(--pc-text-secondary)] border border-[var(--pc-border)]">{ctx}</span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* 挂载场景：真实写入 skills_scenes，未手动指定技能时按场景加载 */}
      <div className="px-4 py-3 border-t border-[var(--pc-border)]">
        <div className="flex items-center justify-between mb-2">
          <span className="text-[11px] font-medium text-[var(--pc-text-secondary)]">挂载场景</span>
          <span className="text-[10.5px] text-[var(--pc-text-subtle)]">已挂载 {scenes.length} / {SCENE_OPTIONS.length}</span>
        </div>
        <div className="flex flex-wrap gap-1 max-h-28 overflow-y-auto scrollbar-thin">
          {SCENE_OPTIONS.map((o) => {
            const on = scenes.includes(o.id);
            return (
              <button
                key={o.id}
                disabled={sceneBusy}
                onClick={() => void toggleScene(o.id)}
                className={`px-2 py-1 rounded-md text-[10.5px] border transition-colors disabled:opacity-50 ${
                  on ? 'bg-[var(--pc-accent-soft)] text-[var(--pc-accent)] border-[var(--pc-accent)]/25'
                     : 'bg-[var(--pc-item)] text-[var(--pc-text-subtle)] border-[var(--pc-border)] hover:text-[var(--pc-text-primary)]'
                }`}
              >
                {on ? '✓ ' : ''}{o.label}
              </button>
            );
          })}
        </div>
        <p className="mt-2 text-[10.5px] text-[var(--pc-text-subtle)] leading-relaxed">挂载后，对应场景在未手动选择技能时会自动使用该技能；导入的通用 SKILL.md 也可在此绑定。</p>
      </div>

      {/* 操作栏 */}
      <div className="p-4 border-t border-[var(--pc-border)] flex items-center gap-2">
        <button
          onClick={() => onToggle(skill)}
          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12.5px] font-medium transition-colors flex-1 justify-center ${
            skill.active
              ? 'bg-[var(--pc-item)] text-[var(--pc-text-secondary)] hover:bg-red-500/10 hover:text-red-500'
              : 'bg-[var(--pc-accent)] text-[var(--pc-text-inverse)] hover:opacity-90'
          }`}
        >
          {skill.active
            ? <><ToggleLeft className="w-3.5 h-3.5" />禁用</>
            : <><ToggleRight className="w-3.5 h-3.5" />激活</>
          }
        </button>
        {skill.source !== 'builtin' && (
          <button
            onClick={() => onEdit(skill)}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12.5px] font-medium bg-[var(--pc-item)] text-[var(--pc-text-secondary)] hover:bg-[var(--pc-hover)] transition-colors"
            title="编辑技能内容"
          >
            <Edit3 className="w-3.5 h-3.5" />
            编辑
          </button>
        )}
        <button
          onClick={() => onExport(skill)}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12.5px] font-medium bg-[var(--pc-item)] text-[var(--pc-text-secondary)] hover:bg-[var(--pc-hover)] transition-colors"
          title="导出为 .skill.md 文件"
        >
          <Download className="w-3.5 h-3.5" />
          导出
        </button>
        {skill.source !== 'builtin' && (
          <button
            onClick={() => onDelete(skill)}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12.5px] font-medium bg-[var(--pc-item)] text-[var(--pc-danger)] hover:bg-[var(--pc-danger-soft)] transition-colors"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    </div>
  );
}

// ── 手动创建技能对话框 ────────────────────────────────────────────
function CreateSkillModal({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: () => void;
}) {
  const { addNotification } = useAppStore();
  const [form, setForm] = useState({
    name: '',
    description: '',
    category: 'general',
    icon: 'Puzzle',
    systemPrompt: '',
    promptPrefix: '',
    version: '1.0.0',
    author: '自定义',
  });
  const [loading, setLoading] = useState(false);

  const handleSubmit = async () => {
    if (!form.name.trim()) {
      addNotification({ title: '缺少名称', body: '请填写技能名称', type: 'warning' });
      return;
    }
    if (!form.systemPrompt.trim()) {
      addNotification({ title: '缺少提示词', body: '请填写系统提示词，这是技能的核心', type: 'warning' });
      return;
    }
    setLoading(true);
    try {
      const mdContent = `## ${form.name}\n\n${form.description}\n\n### 使用说明\n激活后在对应场景中自动注入系统提示词。`;
      await api.createSkill({ ...form, mdContent });
      addNotification({ title: '创建成功', body: `技能「${form.name}」已创建并激活`, type: 'success' });
      onCreated();
      onClose();
    } catch (err) {
      addNotification({ title: '创建失败', body: err instanceof Error ? err.message : '未知错误', type: 'error' });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60" onClick={onClose}>
      <div
        className="w-full max-w-lg bg-[var(--pc-card)] border border-[var(--pc-border)] rounded-2xl shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-[var(--pc-border)]">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-[var(--pc-accent)]" />
            <h3 className="text-[14px] font-semibold text-[var(--pc-text-primary)]">手动创建技能</h3>
          </div>
          <button onClick={onClose} className="p-1 rounded-md text-[var(--pc-text-subtle)] hover:bg-[var(--pc-hover)]">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3 max-h-[70vh] overflow-y-auto">
          {/* 名称 */}
          <div>
            <label className="text-[11px] font-medium text-[var(--pc-text-muted)] block mb-1">技能名称 *</label>
            <input
              className="w-full px-3 py-2 bg-[var(--pc-item)] border border-[var(--pc-border)] rounded-lg text-[13px] text-[var(--pc-text-primary)] focus:outline-none focus:border-[var(--pc-accent)]/60"
              placeholder="如：合同审查专家"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </div>

          {/* 描述 */}
          <div>
            <label className="text-[11px] font-medium text-[var(--pc-text-muted)] block mb-1">简短描述</label>
            <input
              className="w-full px-3 py-2 bg-[var(--pc-item)] border border-[var(--pc-border)] rounded-lg text-[13px] text-[var(--pc-text-primary)] focus:outline-none focus:border-[var(--pc-accent)]/60"
              placeholder="一句话说明这个技能的用途"
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
            />
          </div>

          {/* 分类 + 图标 */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-[11px] font-medium text-[var(--pc-text-muted)] block mb-1">分类</label>
              <select
                className="w-full px-3 py-2 bg-[var(--pc-item)] border border-[var(--pc-border)] rounded-lg text-[13px] text-[var(--pc-text-primary)] focus:outline-none focus:border-[var(--pc-accent)]/60"
                value={form.category}
                onChange={(e) => setForm({ ...form, category: e.target.value })}
              >
                <option value="policy">政策校准</option>
                <option value="material">材料撰写</option>
                <option value="general">通用</option>
              </select>
            </div>
            <div>
              <label className="text-[11px] font-medium text-[var(--pc-text-muted)] block mb-1">图标</label>
              <select
                className="w-full px-3 py-2 bg-[var(--pc-item)] border border-[var(--pc-border)] rounded-lg text-[13px] text-[var(--pc-text-primary)] focus:outline-none focus:border-[var(--pc-accent)]/60"
                value={form.icon}
                onChange={(e) => setForm({ ...form, icon: e.target.value })}
              >
                {Object.keys(ICON_MAP).map((k) => (
                  <option key={k} value={k}>{k}</option>
                ))}
              </select>
            </div>
          </div>

          {/* 系统提示词 */}
          <div>
            <label className="text-[11px] font-medium text-[var(--pc-text-muted)] block mb-1">
              系统提示词 * <span className="text-[var(--pc-text-subtle)] font-normal">（激活后注入给 AI，定义技能行为）</span>
            </label>
            <textarea
              className="w-full px-3 py-2 bg-[var(--pc-item)] border border-[var(--pc-border)] rounded-lg text-[12px] text-[var(--pc-text-primary)] focus:outline-none focus:border-[var(--pc-accent)]/60 resize-none font-mono leading-relaxed"
              rows={6}
              placeholder="你是一名专业的...&#10;&#10;你的核心职责：&#10;1. ...&#10;2. ..."
              value={form.systemPrompt}
              onChange={(e) => setForm({ ...form, systemPrompt: e.target.value })}
            />
          </div>

          {/* 输入前缀（可选） */}
          <div>
            <label className="text-[11px] font-medium text-[var(--pc-text-muted)] block mb-1">
              输入前缀 <span className="text-[var(--pc-text-subtle)] font-normal">（可选，自动追加在每次用户输入前）</span>
            </label>
            <input
              className="w-full px-3 py-2 bg-[var(--pc-item)] border border-[var(--pc-border)] rounded-lg text-[13px] text-[var(--pc-text-primary)] focus:outline-none focus:border-[var(--pc-accent)]/60"
              placeholder="如：请分析以下内容："
              value={form.promptPrefix}
              onChange={(e) => setForm({ ...form, promptPrefix: e.target.value })}
            />
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 px-5 py-4 border-t border-[var(--pc-border)]">
          <button onClick={onClose} className="px-4 py-1.5 text-[13px] rounded-lg bg-[var(--pc-item)] text-[var(--pc-text-secondary)] hover:bg-[var(--pc-hover)]">
            取消
          </button>
          <button
            onClick={handleSubmit}
            disabled={loading}
            className="flex items-center gap-1.5 px-4 py-1.5 text-[13px] rounded-lg bg-[var(--pc-accent)] text-[var(--pc-text-inverse)] hover:opacity-90 disabled:opacity-50"
          >
            {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
            创建技能
          </button>
        </div>
      </div>
    </div>
  );
}

// ── 导入冲突对话框 ────────────────────────────────────────────────
function ConflictModal({
  skillName,
  existingId,
  content,
  onResolve,
  onCancel,
}: {
  skillName: string;
  existingId: string;
  content: string;
  onResolve: () => void;
  onCancel: () => void;
}) {
  const { addNotification } = useAppStore();
  const [loading, setLoading] = useState(false);

  const handleOverwrite = async () => {
    setLoading(true);
    try {
      await api.overwriteSkillMd(content, existingId);
      addNotification({ title: '已更新', body: `技能「${skillName}」已覆盖更新`, type: 'success' });
      onResolve();
    } catch (err) {
      addNotification({ title: '更新失败', body: err instanceof Error ? err.message : '未知错误', type: 'error' });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60">
      <div className="w-full max-w-sm bg-[var(--pc-card)] border border-[var(--pc-border)] rounded-2xl shadow-2xl p-5">
        <div className="flex items-center gap-2 mb-3">
          <AlertCircle className="w-4 h-4 text-amber-500" />
          <h3 className="text-[13px] font-semibold text-[var(--pc-text-primary)]">同名技能已存在</h3>
        </div>
        <p className="text-[12px] text-[var(--pc-text-secondary)] leading-relaxed mb-4">
          已存在同名技能「<strong>{skillName}</strong>」。是否用新版本覆盖更新？
        </p>
        <div className="flex gap-2">
          <button onClick={onCancel} className="flex-1 px-3 py-1.5 text-[12px] rounded-lg bg-[var(--pc-item)] text-[var(--pc-text-secondary)] hover:bg-[var(--pc-hover)]">
            取消
          </button>
          <button
            onClick={handleOverwrite}
            disabled={loading}
            className="flex-1 px-3 py-1.5 text-[12px] rounded-lg bg-[var(--pc-danger)] text-[var(--pc-bg)] hover:opacity-90 disabled:opacity-50 flex items-center justify-center gap-1.5"
          >
            {loading ? <Loader2 className="w-3 h-3 animate-spin" /> : null}
            覆盖更新
          </button>
        </div>
      </div>
    </div>
  );
}

// ── 编辑技能对话框（导入/自建技能可改内容并真实落库） ──────────────
function EditSkillModal({ skill, onClose, onSaved }: { skill: Skill; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState({
    name: skill.name || '',
    description: skill.description || '',
    category: skill.category || 'general',
    systemPrompt: skill.systemPrompt || skill.mdContent || '',
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const submit = async () => {
    if (!form.name.trim() || !form.systemPrompt.trim()) { setError('名称与指令内容均不能为空'); return; }
    setLoading(true);
    setError('');
    try {
      await api.updateSkill(skill.id, {
        name: form.name.trim(),
        description: form.description.trim(),
        category: form.category,
        systemPrompt: form.systemPrompt.trim(),
        mdContent: form.systemPrompt.trim(),
        keywords: skill.keywords || [],
        autoActivate: skill.autoActivate !== false,
      });
      onSaved();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存失败');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60" onClick={onClose}>
      <div className="w-full max-w-lg bg-[var(--pc-card)] border border-[var(--pc-border)] rounded-2xl shadow-2xl overflow-hidden" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-4 border-b border-[var(--pc-border)]">
          <h3 className="text-[14px] font-semibold text-[var(--pc-text-primary)]">编辑技能</h3>
          <button onClick={onClose} className="p-1 rounded-md hover:bg-[var(--pc-hover)] text-[var(--pc-text-muted)]"><X className="w-4 h-4" /></button>
        </div>
        <div className="px-5 py-4 space-y-3 max-h-[70vh] overflow-y-auto">
          <div><label className="block text-[11px] text-[var(--pc-text-muted)] mb-1">名称</label>
            <input className="w-full px-3 py-2 bg-[var(--pc-item)] border border-[var(--pc-border)] rounded-lg text-[13px] text-[var(--pc-text-primary)] focus:outline-none" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
          <div><label className="block text-[11px] text-[var(--pc-text-muted)] mb-1">描述</label>
            <input className="w-full px-3 py-2 bg-[var(--pc-item)] border border-[var(--pc-border)] rounded-lg text-[13px] text-[var(--pc-text-primary)] focus:outline-none" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></div>
          <div><label className="block text-[11px] text-[var(--pc-text-muted)] mb-1">分类</label>
            <select className="w-full px-3 py-2 bg-[var(--pc-item)] border border-[var(--pc-border)] rounded-lg text-[13px] text-[var(--pc-text-primary)] focus:outline-none" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
              <option value="policy">政策校准</option><option value="material">材料撰写</option><option value="general">通用</option>
            </select></div>
          <div><label className="block text-[11px] text-[var(--pc-text-muted)] mb-1">指令内容（Markdown 正文，导入/选择后注入模型）</label>
            <textarea className="w-full h-48 px-3 py-2 bg-[var(--pc-item)] border border-[var(--pc-border)] rounded-lg text-[12px] text-[var(--pc-text-primary)] focus:outline-none resize-none" value={form.systemPrompt} onChange={(e) => setForm({ ...form, systemPrompt: e.target.value })} /></div>
          {error && <p className="text-[12px] text-[var(--pc-danger)]">{error}</p>}
        </div>
        <div className="flex justify-end gap-2 px-5 py-3 border-t border-[var(--pc-border)]">
          <button onClick={onClose} className="px-3 py-1.5 rounded-lg text-[12px] bg-[var(--pc-item)] text-[var(--pc-text-secondary)] hover:bg-[var(--pc-hover)]">取消</button>
          <button onClick={() => void submit()} disabled={loading} className="px-3 py-1.5 rounded-lg text-[12px] bg-[var(--pc-accent)] text-[var(--pc-text-inverse)] hover:opacity-90 disabled:opacity-50">{loading ? '保存中…' : '保存'}</button>
        </div>
      </div>
    </div>
  );
}

// ── 主页面 ────────────────────────────────────────────────────────
export default function SkillsPage() {
  const { skills, setSkills, toggleSkillActive, removeSkill, addNotification } = useAppStore();
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [importLoading, setImportLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [activeCat, setActiveCat] = useState<string | null>(null);
  const [detailSkill, setDetailSkill] = useState<Skill | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [editSkill, setEditSkill] = useState<Skill | null>(null);
  const [conflictState, setConflictState] = useState<{
    skillName: string; existingId: string; content: string;
  } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  /* 每次进入都拉取权威数据并归一化：
     历史库里 keywords 是逗号分隔的裸字符串，store 中若残留旧格式数据会绕过归一化导致详情页 .map 崩溃。 */
  useEffect(() => {
    api.getSkills()
      .then((data) => { setSkills(normalizeSkills(data)); setLoadError(''); })
      .catch((e) => { console.warn('[Skills] 技能列表加载失败', e); setLoadError('技能列表加载失败，请检查后端服务后刷新'); });
  }, [setSkills]);

  /* 详情同步（技能更新后刷新侧边栏） */
  useEffect(() => {
    if (detailSkill) {
      const updated = skills.find((s) => s.id === detailSkill.id);
      if (updated) setDetailSkill(updated);
    }
  }, [skills, detailSkill?.id]);

  const activeCount = skills.filter((s) => s.active).length;

  /* 按分类分组 */
  const grouped = useMemo(() => {
    const cats = ['policy', 'material', 'general'];
    const map: Record<string, Skill[]> = {};
    for (const cat of cats) {
      map[cat] = skills.filter((s) => s.category === cat);
    }
    return map;
  }, [skills]);

  /* 搜索 + 分类过滤 */
  const filteredSkills = useMemo(() => {
    let list = skills;
    if (activeCat) {
      list = list.filter((s) => s.category === activeCat);
    }
    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      list = list.filter((s) =>
        (s.name || '').toLowerCase().includes(q) ||
        (s.description || '').toLowerCase().includes(q) ||
        (s.author || '').toLowerCase().includes(q)
      );
    }
    return list;
  }, [skills, activeCat, searchQuery]);

  const handleToggle = async (skill: Skill) => {
    setLoadingId(skill.id);
    try {
      await toggleSkillActive(skill.id, !skill.active);
      addNotification({
        title: skill.active ? `已关闭「${skill.name}」` : `已开启「${skill.name}」`,
        body: skill.active
          ? '不再向对应场景注入该技能的提示词；场景与模板入口保持可见'
          : '该技能将注入对应场景的 AI 提示词',
        type: 'success',
      });
    } catch (err) {
      addNotification({
        title: '状态切换失败',
        body: err instanceof Error ? err.message : String(err),
        type: 'error',
      });
    } finally {
      setLoadingId(null);
    }
  };

  const handleDelete = async (skill: Skill) => {
    if (skill.source === 'builtin') {
      addNotification({ title: '无法删除', body: '内置技能不可删除，只能禁用', type: 'warning' });
      return;
    }
    try {
      await api.deleteSkill(skill.id);
      removeSkill(skill.id);
      if (detailSkill?.id === skill.id) setDetailSkill(null);
      addNotification({ title: '已删除', body: `技能「${skill.name}」已删除`, type: 'success' });
    } catch (err) {
      addNotification({ title: '删除失败', body: err instanceof Error ? err.message : '未知错误', type: 'error' });
    }
  };

  const handleExport = async (skill: Skill) => {
    try {
      await api.downloadSkillMd(skill.id, skill.name);
    } catch (err) {
      addNotification({ title: '导出失败', body: err instanceof Error ? err.message : '未知错误', type: 'error' });
    }
  };

  /* 导入 .skill.md 或 .zip 文件 */
  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const isZip = file.name.endsWith('.zip');
    const isMd = file.name.endsWith('.md') || file.name.endsWith('.skill.md');

    if (!isZip && !isMd) {
      addNotification({ title: '格式不支持', body: '请上传 .skill.md 或 .zip 格式的技能文件', type: 'error' });
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }

    setImportLoading(true);
    let skillMdContent = '';
    let skillFileName = file.name;
    try {

      if (isZip) {
        const zip = await JSZip.loadAsync(file);
        const files = Object.keys(zip.files);
        const mainEntry = files.find((f) =>
          !zip.files[f].dir && /(?:^|[/\\])SKILL\.md$/i.test(f)
        ) || files.find((f) =>
          !zip.files[f].dir && f.endsWith('.md')
        );

        if (!mainEntry) {
          addNotification({ title: '导入失败', body: 'ZIP 包中未找到 SKILL.md 主控文件', type: 'error' });
          return;
        }

        skillMdContent = await zip.files[mainEntry].async('text');
        skillFileName = mainEntry.split('/').pop() || mainEntry;

        const refs: string[] = [];
        for (const path of files) {
          if (path === mainEntry || zip.files[path].dir || !path.endsWith('.md')) continue;
          const refContent = await zip.files[path].async('text');
          const refName = path.split('/').pop() || path;
          refs.push(`\n\n---\n<!-- ref: ${refName} -->\n${refContent}`);
        }
        if (refs.length > 0) {
          skillMdContent += refs.join('');
        }
      } else {
        skillMdContent = await file.text();
      }

      const result = await api.importSkillMd(skillMdContent, skillFileName) as
        { id?: string; name?: string; error?: string; conflict?: boolean; existingId?: string; parsed?: { name?: string } };

      if (result.conflict && result.existingId) {
        setConflictState({ skillName: result.parsed?.name || skillFileName.replace(/\.skill\.md$|\.md$/i, ''), existingId: result.existingId, content: skillMdContent });
      } else if (result.id) {
        const updated = await api.getSkills();
        setSkills(normalizeSkills(updated));
        addNotification({ title: '导入成功', body: `技能「${result.name}」已激活`, type: 'success' });
      } else {
        addNotification({ title: '导入失败', body: result.error || '解析失败', type: 'error' });
      }
    } catch (err) {
      const e = err as Error & { status?: number; body?: { existingId?: string; parsed?: { name?: string }; error?: string } };
      if (e.status === 409 && e.body?.existingId) {
        setConflictState({
          skillName: e.body.parsed?.name || skillFileName.replace(/\.skill\.md$|\.md$/i, ''),
          existingId: e.body.existingId,
          content: skillMdContent,
        });
      } else {
        addNotification({ title: '导入失败', body: e.message || '文件读取失败', type: 'error' });
      }
    } finally {
      setImportLoading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const refreshSkills = async () => {
    const updated = await api.getSkills();
    setSkills(normalizeSkills(updated));
  };

  return (
    <div className={`flex h-full gap-0 ${detailSkill ? '' : ''}`}>
      {/* ── 左侧主列表 ── */}
      <div className={`flex flex-col min-w-0 ${detailSkill ? 'flex-1' : 'w-full'} space-y-4`}>

        {/* 头部 */}
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-lg font-semibold text-[var(--pc-text-primary)]">技能管理</h2>
            <p className="text-xs text-[var(--pc-text-muted)] mt-0.5">
              已激活 {activeCount} / {skills.length} 个技能
            </p>
          </div>
          <div className="flex items-center gap-2">
            {/* 导入文件按钮 */}
            <button
              onClick={() => fileInputRef.current?.click()}
              disabled={importLoading}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-[var(--pc-item)] border border-[var(--pc-border)] text-[var(--pc-text-primary)] text-[12.5px] font-medium rounded-lg hover:bg-[var(--pc-hover)] transition-colors disabled:opacity-50"
              title="导入通用 Agent Skills（SKILL.md：YAML frontmatter + Markdown 正文）或含 SKILL.md 的 ZIP 技能包"
            >
              {importLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
              导入
            </button>

            {/* 创建按钮 */}
            <button
              onClick={() => setShowCreate(true)}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-[var(--pc-accent)] text-[var(--pc-text-inverse)] text-[12.5px] font-medium rounded-lg hover:opacity-90 transition-opacity"
            >
              <Plus className="w-3.5 h-3.5" />
              新建
            </button>
          </div>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept=".md,.skill.md,.zip"
          className="hidden"
          onChange={handleFileChange}
        />

        {/* 分类筛选标签 + 搜索 */}
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1.5">
            <button
              onClick={() => setActiveCat(null)}
              className={`px-3.5 py-1.5 rounded-full text-[12.5px] font-medium transition-colors ${
                !activeCat
                  ? 'bg-[var(--pc-accent)] text-[var(--pc-text-inverse)]'
                  : 'bg-[var(--pc-item)] text-[var(--pc-text-secondary)] hover:bg-[var(--pc-hover)]'
              }`}
            >
              全部 {skills.length}
            </button>
            {(['policy', 'material', 'general'] as const).map((cat) => {
              const meta = catMeta[cat];
              const count = (grouped[cat] || []).length;
              return (
                <button
                  key={cat}
                  onClick={() => setActiveCat(activeCat === cat ? null : cat)}
                  className={`px-3.5 py-1.5 rounded-full text-[12.5px] font-medium transition-colors ${
                    activeCat === cat
                      ? `${meta.bg} ${meta.color} ring-1 ring-current/20`
                      : 'bg-[var(--pc-item)] text-[var(--pc-text-secondary)] hover:bg-[var(--pc-hover)]'
                  }`}
                >
                  {meta.label} {count}
                </button>
              );
            })}
          </div>
          <div className="flex-1 relative ml-auto max-w-[240px]">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[var(--pc-text-subtle)]" />
            <input
              type="text"
              placeholder="搜索技能..."
              className="w-full pl-8 pr-3 py-1.5 bg-[var(--pc-item)] border border-[var(--pc-border)] rounded-full text-[12px] text-[var(--pc-text-primary)] placeholder:text-[var(--pc-text-subtle)] focus:outline-none focus:border-[var(--pc-accent)]/50 transition-colors"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>
        </div>

        {/* 技能卡片：宽屏一行四个，等高、统一留白 */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3 auto-rows-min overflow-y-auto flex-1 min-h-0 pb-2 scrollbar-thin">
          {filteredSkills.map((skill) => {
            const Icon = getIcon(skill.icon);
            const meta = catMeta[skill.category] || catMeta.general;
            const isLoading = loadingId === skill.id;
            const isSelected = detailSkill?.id === skill.id;
            return (
              <div
                key={skill.id}
                onClick={() => setDetailSkill(isSelected ? null : skill)}
                className={`group relative flex items-center gap-3 px-4 py-4 min-h-[96px] rounded-xl border cursor-pointer transition-all pc-shadow ${
                  isSelected
                    ? 'border-[var(--pc-border-focus)] bg-[var(--pc-card)]'
                    : skill.active
                    ? 'border-[var(--pc-border)] bg-[var(--pc-card)] hover:border-[var(--pc-border-focus)] hover:-translate-y-px'
                    : 'border-[var(--pc-border)] bg-[var(--pc-card)] opacity-50 hover:opacity-100'
                }`}
              >
                {/* 图标：按分类着色 */}
                <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${skill.active && meta ? meta.bg : 'bg-[var(--pc-item)]'}`}>
                  <Icon className={`w-5 h-5 ${skill.active && meta ? meta.color : 'text-[var(--pc-text-subtle)]'}`} strokeWidth={1.8} />
                </div>

                {/* 文字信息 */}
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="text-[13px] font-medium text-[var(--pc-text-primary)] truncate">{skill.name}</span>
                  </div>
                  <div className="flex items-center gap-1.5 mt-1.5 min-w-0">
                    {meta && (
                      <span className="text-[11px] text-[var(--pc-text-muted)] shrink-0 font-medium">{meta.label}</span>
                    )}
                    {skill.source === 'builtin' && (
                      <span className="text-[10px] px-1.5 py-px rounded-md bg-[var(--pc-item)] border border-[var(--pc-border)] text-[var(--pc-text-muted)] shrink-0">内置</span>
                    )}
                  </div>
                  <p className="text-[11.5px] text-[var(--pc-text-subtle)] truncate leading-snug mt-1">{skill.description}</p>
                </div>

                {/* 开关：颜色 + 文案明确区分开启/关闭 */}
                <button
                  onClick={(e) => { e.stopPropagation(); handleToggle(skill); }}
                  disabled={isLoading}
                  className={`shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-md text-[10.5px] font-medium border transition-colors ${
                    skill.active
                      ? 'bg-emerald-500/10 text-emerald-600 border-emerald-500/25 hover:opacity-80'
                      : 'bg-[var(--pc-item)] text-[var(--pc-text-subtle)] border-[var(--pc-border)] hover:text-[var(--pc-text-primary)]'
                  }`}
                  title={skill.active ? '点击关闭该技能' : '点击开启该技能'}
                >
                  {isLoading
                    ? <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    : skill.active
                    ? <ToggleRight className="w-3.5 h-3.5" />
                    : <ToggleLeft className="w-3.5 h-3.5" />
                  }
                  {skill.active ? '已开启' : '已关闭'}
                </button>
              </div>
            );
          })}
        </div>

        {/* 空状态 */}
        {filteredSkills.length === 0 && (
          <div className="flex flex-col items-center justify-center py-16 text-[var(--pc-text-subtle)]">
            <Puzzle className="w-8 h-8 mb-2 opacity-30" />
            {loadError ? (
              <>
                <p className="text-sm text-[var(--pc-danger)]">{loadError}</p>
                <button onClick={() => { setLoadError(''); api.getSkills().then((d) => setSkills(normalizeSkills(d))).catch((e) => setLoadError(e instanceof Error ? e.message : '加载失败')); }} className="text-xs mt-2 px-3 py-1.5 rounded-lg border border-[var(--pc-border)] hover:bg-[var(--pc-hover)]">重试</button>
              </>
            ) : (
              <>
                <p className="text-sm">{searchQuery ? '没有匹配的技能' : '暂无技能'}</p>
                <p className="text-xs mt-1">点击「导入」或「新建」开始使用</p>
              </>
            )}
          </div>
        )}
      </div>

      {/* ── 右侧详情面板 ── */}
      {detailSkill && (
        <div className="w-96 shrink-0 ml-4">
          <SkillDetailPanel
            skill={detailSkill}
            onClose={() => setDetailSkill(null)}
            onToggle={handleToggle}
            onDelete={handleDelete}
            onExport={handleExport}
            onEdit={setEditSkill}
          />
        </div>
      )}

      {/* ── 模态层 ── */}
      {showCreate && (
        <CreateSkillModal
          onClose={() => setShowCreate(false)}
          onCreated={refreshSkills}
        />
      )}

      {editSkill && (
        <EditSkillModal
          skill={editSkill}
          onClose={() => setEditSkill(null)}
          onSaved={refreshSkills}
        />
      )}

      {conflictState && (
        <ConflictModal
          skillName={conflictState.skillName}
          existingId={conflictState.existingId}
          content={conflictState.content}
          onResolve={async () => {
            setConflictState(null);
            await refreshSkills();
          }}
          onCancel={() => setConflictState(null)}
        />
      )}
    </div>
  );
}
