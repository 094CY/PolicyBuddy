import { useEffect, useRef, useState } from 'react';
import {
  Paperclip, Puzzle, Cpu, BookOpen, ChevronDown, CheckCircle2,
  Search, X, Send, Loader2, Sparkles, Zap, FileText,
} from 'lucide-react';
import { useAppStore } from '../../stores/appStore';
import { isModelReady, isLocalModel, usableModels, activeUsableModel } from '../../utils/model';

export type ComposerMode = 'policy' | 'material' | 'chat' | 'adjust';

export interface KbItem { id: string; type: 'policy' | 'local' | 'workdata'; title: string }

/** 占位提示按「模式 + 具体场景」生成，让每个 tab 下面的输入框说明有实际指导意义 */
const POLICY_HINTS: Record<string, string> = {
  A: '上传上级政策与下级执行文件，说明需重点比对的条款、地区或口径…',
  B: '上传待解析的政策文件，说明要提取的要素（发文机关、目标、执行要求）…',
  C: '上传待审材料，说明合规审查依据与重点关注的风险点…',
  D: '上传政策文件，说明执行清单的覆盖范围与责任主体…',
  E: '上传材料，说明汇报对象、决策事项与需要给出的建议…',
  custom: '描述需要分析的问题，并上传相关材料…',
};
const MATERIAL_HINTS: Record<string, string> = {
  M1: '说明总结的时间范围、重点工作、成效数据与字数要求…',
  M2: '说明申报项目、资金规模、政策依据与申报要点…',
  M3: '说明调研主题、地区、样本来源与报告结构…',
  M4: '说明问题来源、整改要求、责任单位与完成时限…',
  M5: '说明请示事项、政策依据、背景与拟请上级明确的问题…',
  M6: '说明宣传主题、目标受众、发布载体与行文语气…',
  M7: '粘贴或上传待润色原文，说明希望调整的文风、结构与重点…',
};

export function composerPlaceholder(mode: ComposerMode, scene?: string): string {
  if (mode === 'policy') return POLICY_HINTS[scene || ''] || POLICY_HINTS.custom;
  if (mode === 'material') return MATERIAL_HINTS[scene || ''] || '说明材料主题、用途、字数与重点…';
  if (mode === 'adjust') return '继续调整：如「第二段更简洁」「补充责任单位和完成时限」…';
  return '输入你的问题，可上传文件让 AI 结合文件内容回答…';
}

interface Props {
  mode: ComposerMode;
  scene?: string;
  value: string;
  onChange: (v: string) => void;
  onSend: () => void;
  loading?: boolean;
  canSend?: boolean;
  sendLabel?: string;
  /** 上传区（校准/材料模式的多个文件按钮），渲染在输入框上方 */
  header?: React.ReactNode;
  /** 受控上下文：页面仍持有这些状态用于构造请求 */
  kbItems: KbItem[];
  onKbItemsChange: (v: KbItem[]) => void;
  skillId: string | null;
  onSkillChange: (v: string | null) => void;
  onUpload: () => void;
  uploadedFileName?: string;
  onClearUpload?: () => void;
  /** 是否启用 Enter 发送（Shift+Enter 换行） */
  enterToSend?: boolean;
  /** 紧凑模式：底部「继续调整」 */
  compact?: boolean;
  /** 输入框折叠（材料模式生成后） */
  inputCollapsed?: boolean;
  onToggleCollapse?: () => void;
}

/**
 * 新任务三种模式与结果页「继续调整」共用的唯一输入组件。
 * 同一套卡片框架 + 同一套底部工具栏（上传 / 技能 / @知识库 / 模型 / 发送），
 * 卡片内部不画横线，靠留白分层；上下文状态由页面受控持有。
 */
export default function UnifiedComposer({
  mode, scene, value, onChange, onSend, loading, canSend, sendLabel,
  header, kbItems, onKbItemsChange, skillId, onSkillChange,
  onUpload, uploadedFileName, onClearUpload,
  enterToSend = false, compact = false, inputCollapsed = false, onToggleCollapse,
}: Props) {
  const { settings, setActiveModel, skills, policyDocs, localKnowledges, workDatas } = useAppStore();
  // 全应用唯一的模型口径：只列已接入且可用模型，active 失效自动回退
  const activeModel = activeUsableModel(settings);
  const enabledModels = usableModels(settings);

  const [openMenu, setOpenMenu] = useState<'model' | 'kb' | 'skill' | null>(null);
  const [skillQuery, setSkillQuery] = useState('');
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!openMenu) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpenMenu(null);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [openMenu]);

  const toggleKb = (item: KbItem) => {
    const exists = kbItems.some((i) => i.id === item.id && i.type === item.type);
    onKbItemsChange(exists ? kbItems.filter((i) => !(i.id === item.id && i.type === item.type)) : [...kbItems, item]);
  };

  const kbSources: Array<{ label: string; items: KbItem[] }> = [
    { label: '政策文件', items: policyDocs.map((d) => ({ id: d.id, type: 'policy' as const, title: d.title })) },
    { label: '地方知识', items: localKnowledges.map((k) => ({ id: k.id, type: 'local' as const, title: k.title })) },
    { label: '工作数据', items: workDatas.map((w) => ({ id: w.id, type: 'workdata' as const, title: `${w.year}年 ${w.indicator}` })) },
  ].filter((g) => g.items.length > 0);

  const activeSkills = skills.filter((s) => s.active);
  const filteredSkills = activeSkills.filter((s) => !skillQuery || s.name.toLowerCase().includes(skillQuery.toLowerCase()));
  const modelReady = isModelReady(activeModel);
  const sendDisabled = loading || (canSend !== undefined ? !canSend : !value.trim());
  const label = sendLabel || (mode === 'policy' ? '开始分析' : mode === 'material' ? '生成材料' : '发送');

  const toolBtn = 'inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-[12px] text-[var(--pc-text-subtle)] hover:text-[var(--pc-text-primary)] hover:bg-[var(--pc-hover)] transition-colors';

  return (
    <div ref={rootRef} className="w-full">
      <div className={`relative w-full rounded-2xl border border-[var(--pc-border)] bg-[var(--pc-card)] pc-shadow flex flex-col ${compact ? '' : 'min-h-[168px]'}`}>
      {/* 上传区（页面按需提供），与输入框之间无横线 */}
      {header && (
        <div className="px-5 pt-4 pb-1 flex items-start justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-0">{header}</div>
          {onToggleCollapse && (
            <button onClick={onToggleCollapse} className="shrink-0 flex items-center gap-1 px-2 py-1 rounded-md text-[11.5px] text-[var(--pc-text-subtle)] hover:text-[var(--pc-accent)] hover:bg-[var(--pc-hover)]">
              {inputCollapsed ? '展开' : '收起'}
            </button>
          )}
        </div>
      )}

      {/* 已选知识库 / 已上传文件：轻量标签，不用横线 */}
      {(kbItems.length > 0 || uploadedFileName) && (
        <div className="px-5 pt-2 flex flex-wrap gap-1.5">
          {kbItems.map((item) => (
            <span key={`${item.type}-${item.id}`} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[var(--pc-accent-soft)] text-[11.5px] text-[var(--pc-accent)] border border-[var(--pc-accent)]/20">
              {item.title}
              <button onClick={() => toggleKb(item)} className="hover:opacity-70"><X className="w-3 h-3" /></button>
            </span>
          ))}
          {uploadedFileName && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[var(--pc-item)] text-[11.5px] text-[var(--pc-text-secondary)] border border-[var(--pc-border)]">
              <FileText className="w-3 h-3" />
              <span className="max-w-[180px] truncate">{uploadedFileName}</span>
              {onClearUpload && <button onClick={onClearUpload} className="hover:opacity-70"><X className="w-3 h-3" /></button>}
            </span>
          )}
        </div>
      )}

      {/* 输入框：统一高度与占位文案 */}
      {!inputCollapsed && (
        <div className={`px-5 ${compact ? 'py-2.5' : 'pt-3 pb-1'}`}>
          <textarea
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={(e) => {
              if (enterToSend && e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); onSend(); }
            }}
            placeholder={composerPlaceholder(mode, scene)}
            rows={compact ? 1 : 2}
            className={`w-full bg-transparent text-[14px] text-[var(--pc-text-primary)] placeholder:text-[var(--pc-text-subtle)] resize-none focus:outline-none leading-relaxed scrollbar-thin ${compact ? 'min-h-[32px] max-h-[80px]' : 'min-h-[88px] max-h-[200px]'}`}
          />
        </div>
      )}

      {/* 统一底部工具栏：上传 / 技能 / @知识库 / 模型 / 发送；卡片内无横线分割 */}
      <div className="mt-auto px-4 pb-3 pt-2 flex items-center gap-1 flex-wrap">
        {!compact && (
          <>
        <button onClick={onUpload} title="上传文件" className={toolBtn}><Paperclip className="w-3.5 h-3.5" /></button>

        <div className="relative">
          <button onClick={() => setOpenMenu(openMenu === 'skill' ? null : 'skill')}
            className={`${toolBtn} ${openMenu === 'skill' || skillId ? 'text-[var(--pc-accent)] bg-[var(--pc-accent-soft)]' : ''}`}>
            <Puzzle className="w-3.5 h-3.5" />
            <span className="max-w-[80px] truncate">{skillId ? (skills.find((s) => s.id === skillId)?.name || '技能') : '技能'}</span>
          </button>
          {openMenu === 'skill' && (
            <div className="absolute bottom-full left-0 mb-1 w-56 max-h-64 overflow-y-auto bg-[var(--pc-card)] border border-[var(--pc-border)] rounded-lg shadow-lg py-1 z-30">
              <div className="px-2 pb-1.5">
                <div className="relative">
                  <Search className="absolute left-2 top-1/2 -translate-y-1/2 w-3 h-3 text-[var(--pc-text-subtle)]" />
                  <input value={skillQuery} onChange={(e) => setSkillQuery(e.target.value)} placeholder="搜索技能"
                    className="w-full pl-7 pr-2 py-1 bg-[var(--pc-item)] border border-[var(--pc-border)] rounded-md text-[11px] text-[var(--pc-text-primary)] focus:outline-none" />
                </div>
              </div>
              <button onClick={() => { onSkillChange(null); setOpenMenu(null); }} className="w-full flex items-center gap-2 px-3 py-1.5 text-[12px] text-[var(--pc-text-primary)] hover:bg-[var(--pc-hover)]">
                <CheckCircle2 className={`w-3.5 h-3.5 ${!skillId ? 'text-[var(--pc-accent)]' : 'opacity-0'}`} />不启用技能
              </button>
              {filteredSkills.map((s) => (
                <button key={s.id} onClick={() => { onSkillChange(s.id); setOpenMenu(null); }}
                  className="w-full flex items-center gap-2 px-3 py-1.5 text-[12px] text-[var(--pc-text-primary)] hover:bg-[var(--pc-hover)]">
                  <CheckCircle2 className={`w-3.5 h-3.5 ${skillId === s.id ? 'text-[var(--pc-accent)]' : 'opacity-0'}`} />
                  <span className="truncate">{s.name}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="relative">
          <button onClick={() => setOpenMenu(openMenu === 'kb' ? null : 'kb')}
            className={`${toolBtn} ${openMenu === 'kb' || kbItems.length ? 'text-[var(--pc-accent)] bg-[var(--pc-accent-soft)]' : ''}`}>
            <BookOpen className="w-3.5 h-3.5" />@知识库
            {kbItems.length > 0 && <span className="text-[10px] px-1 rounded-full bg-[var(--pc-accent)] text-[var(--pc-text-inverse)]">{kbItems.length}</span>}
          </button>
          {openMenu === 'kb' && (
            <div className="absolute bottom-full left-0 mb-1 w-64 max-h-64 overflow-y-auto bg-[var(--pc-card)] border border-[var(--pc-border)] rounded-lg shadow-lg py-1 z-30">
              {kbSources.length === 0 && <p className="px-3 py-3 text-[11px] text-[var(--pc-text-subtle)]">知识库为空，请先到「知识库」添加</p>}
              {kbSources.map((group) => (
                <div key={group.label}>
                  <div className="px-3 py-1 text-[10px] text-[var(--pc-text-subtle)] font-medium">{group.label}</div>
                  {group.items.map((item) => {
                    const selected = kbItems.some((i) => i.id === item.id && i.type === item.type);
                    return (
                      <button key={`${item.type}-${item.id}`} onClick={() => toggleKb(item)}
                        className="w-full flex items-center gap-2 px-3 py-1.5 text-[12px] text-[var(--pc-text-primary)] hover:bg-[var(--pc-hover)]">
                        <CheckCircle2 className={`w-3.5 h-3.5 shrink-0 ${selected ? 'text-[var(--pc-accent)]' : 'opacity-0'}`} />
                        <span className="truncate">{item.title}</span>
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          )}
        </div>

          </>
        )}
        <div className="relative">
          <button onClick={() => setOpenMenu(openMenu === 'model' ? null : 'model')}
            className={`${toolBtn} ${openMenu === 'model' ? 'text-[var(--pc-text-primary)]' : ''}`}>
            <Cpu className="w-3.5 h-3.5" />
            <span className="max-w-[110px] truncate">{modelReady ? (activeModel?.name || '模型') : '未配置模型'}</span>
            <span className={`w-1.5 h-1.5 rounded-full ${modelReady ? 'bg-[var(--pc-success)]' : 'bg-amber-500'}`} />
            <ChevronDown className="w-3 h-3" />
          </button>
          {openMenu === 'model' && (
            <div className="absolute bottom-full left-0 mb-1 w-64 max-h-64 overflow-y-auto bg-[var(--pc-card)] border border-[var(--pc-border)] rounded-lg shadow-lg py-1 z-30">
              {enabledModels.length === 0 && <p className="px-3 py-3 text-[11px] text-[var(--pc-text-subtle)]">尚未接入模型，请到「设置 → AI 模型」检测本地模型或添加云端模型</p>}
              {enabledModels.map(({ model: m, index }) => (
                <button key={index} onClick={() => { setActiveModel(index); setOpenMenu(null); }}
                  className="w-full flex items-center gap-2 px-3 py-2 text-[12px] text-[var(--pc-text-primary)] hover:bg-[var(--pc-hover)]">
                  <CheckCircle2 className={`w-3.5 h-3.5 shrink-0 ${m === activeModel ? 'text-[var(--pc-accent)]' : 'opacity-0'}`} />
                  <span className="min-w-0 flex-1">
                    <span className="font-medium truncate block">{m.name}</span>
                    <span className="text-[10px] text-[var(--pc-text-subtle)] truncate block">{m.model}</span>
                  </span>
                  {isLocalModel(m) && <span className="ml-auto text-[10px] text-[var(--pc-text-subtle)] shrink-0">本地</span>}
                </button>
              ))}
            </div>
          )}
        </div>

        <button onClick={onSend} disabled={sendDisabled}
          className="ml-auto shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium bg-[var(--pc-accent)] text-[var(--pc-text-inverse)] disabled:opacity-40 disabled:cursor-not-allowed hover:opacity-90 transition-opacity">
          {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" />
            : mode === 'policy' ? <Zap className="w-3.5 h-3.5" />
              : mode === 'material' ? <Sparkles className="w-3.5 h-3.5" />
                : <Send className="w-3.5 h-3.5" />}
          {loading ? '处理中…' : label}
        </button>
      </div>

      </div>
      {!compact && (
        <p className="text-center text-[10px] text-[var(--pc-text-subtle)] mt-2">
          AI 生成内容仅供参考，请核实重要信息
        </p>
      )}
    </div>
  );
}
