import { useMemo, useState } from 'react';
import type { AnalysisResult, DeviationItem, SuggestionItem, ActionItem, DecisionBrief, DocElements } from '../../types';
import {
  AlertTriangle, ShieldAlert, ShieldCheck, ChevronRight, ChevronDown,
  FileText, ListChecks, Lightbulb, ClipboardList, GraduationCap, Info,
  CheckCircle2, Clock, CircleDot, Building2, Hash, Calendar, Users, Target,
  Banknote, CalendarClock, Paperclip, MessageSquareText, MapPin, Scale,
} from 'lucide-react';

/* ═══════════════════════════════════════════════════════════════
   分析报告（只读）
   信息架构依据：审计/合规报告「结论先行 · 按决策组织 · 短在顶部细节在下」。
   本组件：一块结论带（单一视觉重点）+ 自解释分区导航 + 一次只显示一个分区。
   所有色值来自项目 --pc-* 语义变量；不引入新数值体系。
   ═══════════════════════════════════════════════════════════════ */

interface Props { result: AnalysisResult; fileName?: string }

type SectionKey = 'findings' | 'suggestions' | 'actions' | 'brief' | 'facts';

const severityMeta: Record<string, { label: string; color: string; soft: string; order: number }> = {
  critical: { label: '严重', color: 'var(--pc-danger)', soft: 'var(--pc-danger-soft)', order: 0 },
  warning: { label: '警告', color: 'var(--pc-warning)', soft: 'var(--pc-warning-soft)', order: 1 },
  info: { label: '提示', color: 'var(--pc-info)', soft: 'var(--pc-info-soft)', order: 2 },
};

const statusMeta: Record<string, { label: string; color: string }> = {
  completed: { label: '已完成', color: 'var(--pc-success)' },
  in_progress: { label: '进行中', color: 'var(--pc-info)' },
  pending: { label: '待处理', color: 'var(--pc-text-subtle)' },
};

export default function AnalysisReport({ result, fileName }: Props) {
  const isParseMode = result.parseMode === 'single' || !!result.docElements;
  const deviations = Array.isArray(result.deviations) ? result.deviations : [];
  const suggestions = Array.isArray(result.suggestions) ? result.suggestions : [];
  const actions = Array.isArray(result.actionList) ? result.actionList : [];
  const brief = result.decisionBrief;
  const doc = result.docElements;

  const sections = useMemo(() => {
    const list: { key: SectionKey; label: string; icon: React.ElementType; count?: number }[] = [];
    if (isParseMode) list.push({ key: 'facts', label: '文件要素', icon: FileText });
    if (deviations.length) list.push({ key: 'findings', label: '关键问题', icon: ShieldAlert, count: deviations.length });
    if (suggestions.length) list.push({ key: 'suggestions', label: '整改建议', icon: Lightbulb, count: suggestions.length });
    if (actions.length) list.push({ key: 'actions', label: '执行清单', icon: ClipboardList, count: actions.length });
    if (brief) list.push({ key: 'brief', label: '决策简报', icon: GraduationCap });
    if (!isParseMode && doc) list.push({ key: 'facts', label: '原文信息', icon: FileText });
    return list;
  }, [isParseMode, deviations.length, suggestions.length, actions.length, brief, doc]);

  const [active, setActive] = useState<SectionKey | null>(null);
  const current = active && sections.some((s) => s.key === active) ? active : (sections[0]?.key ?? null);

  return (
    <div className="w-full max-w-[980px] mx-auto">
      <VerdictBand result={result} fileName={fileName} deviations={deviations} actions={actions} />

      {sections.length > 0 ? (
        <>
          {/* 分区导航：自解释的分段控件，选中态一眼可辨 */}
          <div className="mt-5 flex items-center gap-1.5 flex-wrap" role="tablist" aria-label="报告分区">
            {sections.map((s) => {
              const Icon = s.icon;
              const on = current === s.key;
              return (
                <button key={s.key} role="tab" aria-selected={on} onClick={() => setActive(s.key)}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12.5px] transition-colors ${
                    on ? 'bg-[var(--pc-accent-soft)] text-[var(--pc-text-primary)] font-medium'
                       : 'text-[var(--pc-text-muted)] hover:text-[var(--pc-text-primary)] hover:bg-[var(--pc-item)]'
                  }`}>
                  <Icon className="w-3.5 h-3.5" />{s.label}
                  {s.count !== undefined && <span className="text-[10.5px] tabular-nums opacity-70">{s.count}</span>}
                </button>
              );
            })}
          </div>

          <div className="mt-4" role="tabpanel">
            {current === 'findings' && <FindingsSection items={deviations} />}
            {current === 'suggestions' && <SuggestionsSection items={suggestions} />}
            {current === 'actions' && <ActionsSection items={actions} />}
            {current === 'brief' && brief && <BriefSection brief={brief} />}
            {current === 'facts' && doc && <FactsSection doc={doc} summary={result.summary} parseNotes={result.parseNotes} />}
          </div>
        </>
      ) : (
        <div className="mt-5 px-5 py-8 text-center text-[12.5px] text-[var(--pc-text-subtle)]">
          该结果仅包含摘要，无结构化明细。
        </div>
      )}
    </div>
  );
}

/* ── 结论带：全屏唯一强调元素 ─────────────────────────────── */
function VerdictBand({ result, fileName, deviations, actions }: {
  result: AnalysisResult; fileName?: string; deviations: DeviationItem[]; actions: ActionItem[];
}) {
  const level = result.riskLevel;
  const meta = level === 'high'
    ? { label: '高风险', color: 'var(--pc-danger)', soft: 'var(--pc-danger-soft)', Icon: AlertTriangle }
    : level === 'medium'
      ? { label: '中风险', color: 'var(--pc-warning)', soft: 'var(--pc-warning-soft)', Icon: ShieldAlert }
      : level === 'low'
        ? { label: '低风险', color: 'var(--pc-success)', soft: 'var(--pc-success-soft)', Icon: ShieldCheck }
        : { label: '已完成', color: 'var(--pc-text-secondary)', soft: 'var(--pc-item)', Icon: CheckCircle2 };
  const { Icon } = meta;
  const criticalCount = deviations.filter((d) => d.severity === 'critical').length;
  const pendingCount = actions.filter((a) => a.status !== 'completed').length;
  const score = typeof result.riskScore === 'number' ? Math.min(100, Math.max(0, result.riskScore)) : null;

  return (
    <section className="rounded-2xl border border-[var(--pc-border)] bg-[var(--pc-card)] pc-shadow overflow-hidden">
      <div className="px-6 py-5" style={{ borderLeft: `4px solid ${meta.color}` }}>
        <div className="flex items-start gap-4">
          <div className="shrink-0 w-10 h-10 rounded-xl flex items-center justify-center" style={{ background: meta.soft, color: meta.color }}>
            <Icon className="w-5 h-5" />
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2.5 flex-wrap">
              <span className="text-[15px] font-semibold" style={{ color: meta.color }}>{meta.label}</span>
              {score !== null && (
                <span className="text-[12px] text-[var(--pc-text-muted)] tabular-nums">风险评分 {score}/100</span>
              )}
              {fileName && <span className="text-[11.5px] text-[var(--pc-text-subtle)] truncate max-w-[320px]" title={fileName}>{fileName}</span>}
            </div>
            <p className="mt-2 text-[13.5px] leading-[1.75] text-[var(--pc-text-primary)]">
              {result.summary || '本次分析未产出文字结论，请查看下方结构化明细。'}
            </p>
          </div>
        </div>

        {/* 关键数字：一行给「我要做什么」 */}
        {(deviations.length > 0 || actions.length > 0) && (
          <div className="mt-4 pt-3.5 border-t border-[var(--pc-border)] flex items-center gap-6 flex-wrap text-[12px]">
            <Stat icon={ShieldAlert} value={criticalCount} label="严重问题" color={criticalCount > 0 ? 'var(--pc-danger)' : 'var(--pc-text-subtle)'} />
            <Stat icon={ListChecks} value={deviations.length} label="问题总数" />
            <Stat icon={ClipboardList} value={pendingCount} label="待办事项" color={pendingCount > 0 ? 'var(--pc-warning)' : 'var(--pc-text-subtle)'} />
            {score === null && <span className="text-[var(--pc-text-subtle)]">以结构化明细为准</span>}
          </div>
        )}
      </div>
    </section>
  );
}

function Stat({ icon: Icon, value, label, color }: { icon: React.ElementType; value: number; label: string; color?: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <Icon className="w-3.5 h-3.5" style={{ color: color || 'var(--pc-text-subtle)' }} />
      <span className="font-semibold tabular-nums" style={{ color: color || 'var(--pc-text-primary)' }}>{value}</span>
      <span className="text-[var(--pc-text-subtle)]">{label}</span>
    </span>
  );
}

/* ── 关键问题：紧凑列表 + 按需展开依据/建议 ────────────────── */
function FindingsSection({ items }: { items: DeviationItem[] }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const sorted = [...items].sort((a, b) => (severityMeta[a.severity]?.order ?? 9) - (severityMeta[b.severity]?.order ?? 9));
  return (
    <>
      <SectionIntro icon={ShieldAlert} title="关键问题" desc="按严重度排序。点击任一条查看政策依据与整改建议。" />
      <div className="mt-3 space-y-2">
      {sorted.map((d) => {
        const m = severityMeta[d.severity] || severityMeta.info;
        const open = openId === d.id;
        return (
          <div key={d.id} className="rounded-xl border border-[var(--pc-border)] bg-[var(--pc-card)] overflow-hidden">
            <button onClick={() => setOpenId(open ? null : d.id)} aria-expanded={open}
              className="w-full flex items-start gap-3 px-4 py-3 text-left hover:bg-[var(--pc-item)] transition-colors">
              <span className="shrink-0 mt-0.5 w-1.5 h-1.5 rounded-full" style={{ background: m.color }} />
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-[12.5px] font-medium text-[var(--pc-text-primary)]">{d.type}</span>
                  <span className="text-[10.5px] px-1.5 py-px rounded" style={{ background: m.soft, color: m.color }}>{m.label}</span>
                  {d.location && <span className="text-[11px] text-[var(--pc-text-subtle)] ml-auto truncate max-w-[240px]">{d.location}</span>}
                </div>
                <p className={`mt-1 text-[12.5px] leading-relaxed text-[var(--pc-text-secondary)] ${open ? '' : 'line-clamp-2'}`}>{d.description}</p>
              </div>
              {open ? <ChevronDown className="w-4 h-4 text-[var(--pc-text-subtle)] shrink-0 mt-1" /> : <ChevronRight className="w-4 h-4 text-[var(--pc-text-subtle)] shrink-0 mt-1" />}
            </button>
            {open && (d.policyBasis || d.suggestedFix) && (
              <div className="px-4 pb-4 pt-1 space-y-3 border-t border-[var(--pc-border)]">
                {d.policyBasis && <DetailRow icon={Scale} label="政策依据" text={d.policyBasis} />}
                {d.suggestedFix && <DetailRow icon={Lightbulb} label="整改建议" text={d.suggestedFix} />}
              </div>
            )}
          </div>
        );
      })}
      </div>
    </>
  );
}

function DetailRow({ icon: Icon, label, text }: { icon: React.ElementType; label: string; text: string }) {
  return (
    <div className="flex items-start gap-2.5">
      <Icon className="w-3.5 h-3.5 text-[var(--pc-text-subtle)] mt-0.5 shrink-0" />
      <div className="min-w-0">
        <span className="text-[11px] text-[var(--pc-text-subtle)]">{label}</span>
        <p className="text-[12.5px] leading-relaxed text-[var(--pc-text-primary)] mt-0.5">{text}</p>
      </div>
    </div>
  );
}

/* ── 整改建议：按优先级、编号清晰 ─────────────────────────── */
function SuggestionsSection({ items }: { items: SuggestionItem[] }) {
  const sorted = [...items].sort((a, b) => (a.priority ?? 99) - (b.priority ?? 99));
  return (
    <>
      <SectionIntro icon={Lightbulb} title="整改建议" desc="按优先级排序，可直接作为整改方案条目。" />
      <div className="mt-3 space-y-2">
        {sorted.map((s, i) => (
          <div key={s.id} className="flex items-start gap-3 px-4 py-3 rounded-xl border border-[var(--pc-border)] bg-[var(--pc-card)]">
            <span className="shrink-0 w-6 h-6 rounded-lg bg-[var(--pc-accent-soft)] text-[var(--pc-text-primary)] text-[11.5px] font-semibold flex items-center justify-center tabular-nums">{i + 1}</span>
            <div className="min-w-0">
              <div className="text-[11px] text-[var(--pc-accent)] font-medium">{s.category}</div>
              <p className="text-[12.5px] leading-relaxed text-[var(--pc-text-primary)] mt-1">{s.content}</p>
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

/* ── 执行清单：责任人 / 时限 / 状态一行可读 ─────────────────── */
function ActionsSection({ items }: { items: ActionItem[] }) {
  return (
    <>
      <SectionIntro icon={ClipboardList} title="执行清单" desc="按截止日期排序，明确责任人与办理状态。" />
      <div className="mt-3 space-y-2">
        {[...items].sort((a, b) => (a.deadline || '').localeCompare(b.deadline || '')).map((a) => {
          const st = statusMeta[a.status] || statusMeta.pending;
          return (
            <div key={a.id} className="flex items-start gap-3 px-4 py-3 rounded-xl border border-[var(--pc-border)] bg-[var(--pc-card)]">
              <span className="shrink-0 mt-1" style={{ color: st.color }}>
                {a.status === 'completed' ? <CheckCircle2 className="w-4 h-4" /> : a.status === 'in_progress' ? <CircleDot className="w-4 h-4" /> : <Clock className="w-4 h-4" />}
              </span>
              <div className="flex-1 min-w-0">
                <p className="text-[12.5px] leading-relaxed text-[var(--pc-text-primary)]">{a.content}</p>
                <div className="mt-1.5 flex items-center gap-3 flex-wrap text-[11px] text-[var(--pc-text-subtle)]">
                  <span className="inline-flex items-center gap-1"><Users className="w-3 h-3" />{a.responsible || '未指定'}</span>
                  <span className="inline-flex items-center gap-1"><CalendarClock className="w-3 h-3" />{a.deadline || '未设时限'}</span>
                  <span className="inline-flex items-center gap-1" style={{ color: st.color }}>{st.label}</span>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </>
  );
}

/* ── 决策简报：面向领导的一页纸，title/risks 补全 ──────────── */
function BriefSection({ brief }: { brief: DecisionBrief }) {
  return (
    <>
      <SectionIntro icon={GraduationCap} title={brief.title || '决策简报'} desc="供汇报与决策参考的结论性内容。" />
      <div className="mt-3 space-y-3">
        {brief.background && (
          <div className="rounded-xl border border-[var(--pc-border)] bg-[var(--pc-card)] px-5 py-4">
            <h4 className="text-[12px] font-medium text-[var(--pc-text-primary)] mb-1.5">背景</h4>
            <p className="text-[12.5px] leading-relaxed text-[var(--pc-text-secondary)] whitespace-pre-wrap">{brief.background}</p>
          </div>
        )}
        <BriefList icon={AlertTriangle} label="关键问题" items={brief.issues} color="var(--pc-warning)" />
        <BriefList icon={CheckCircle2} label="建议" items={brief.recommendations} color="var(--pc-success)" />
        <BriefList icon={ShieldAlert} label="风险提示" items={brief.risks} color="var(--pc-danger)" />
      </div>
    </>
  );
}

function BriefList({ icon: Icon, label, items, color }: { icon: React.ElementType; label: string; items: string[]; color: string }) {
  if (!Array.isArray(items) || items.length === 0) return null;
  return (
    <div className="rounded-xl border border-[var(--pc-border)] bg-[var(--pc-card)] px-5 py-4">
      <h4 className="flex items-center gap-1.5 text-[12px] font-medium text-[var(--pc-text-primary)] mb-2.5">
        <Icon className="w-3.5 h-3.5" style={{ color }} />{label}
      </h4>
      <ol className="space-y-2">
        {items.map((t, i) => (
          <li key={i} className="flex items-start gap-2.5 text-[12.5px] leading-relaxed text-[var(--pc-text-secondary)]">
            <span className="shrink-0 w-4 text-[11px] tabular-nums" style={{ color }}>{i + 1}.</span><span>{t}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

/* ── 文件要素：元信息表 + 目标/要求/资金/时间节点 ───────────── */
function FactsSection({ doc, summary, parseNotes }: { doc: DocElements; summary?: string; parseNotes?: string }) {
  const facts: { icon: React.ElementType; label: string; value?: string }[] = [
    { icon: Building2, label: '发文机关', value: doc.issuer },
    { icon: Hash, label: '发文字号', value: doc.docNumber },
    { icon: Calendar, label: '成文日期', value: doc.date },
    { icon: Users, label: '主送机关', value: doc.recipient },
    { icon: Target, label: '政策对象', value: doc.targetObject },
    { icon: MapPin, label: '政策层级', value: doc.policyLevel },
    { icon: MessageSquareText, label: '文件类型', value: doc.policyType },
    { icon: Info, label: '领域', value: doc.domain },
  ];
  const shown = facts.filter((f) => f.value);
  return (
    <>
      <SectionIntro icon={FileText} title={doc.title || '文件要素'} desc="从原文抽取的结构化信息，供核对与引用。" />
      <div className="mt-3 space-y-3">
        {parseNotes && (
          <div className="px-4 py-3 rounded-xl" style={{ background: 'var(--pc-warning-soft)', color: 'var(--pc-warning)' }}>
            <div className="flex items-center gap-1.5 text-[11.5px] font-medium"><Info className="w-3.5 h-3.5" />解析备注</div>
            <p className="mt-1 text-[12px] text-[var(--pc-text-secondary)]">{parseNotes}</p>
          </div>
        )}
        {shown.length > 0 && (
          <div className="rounded-xl border border-[var(--pc-border)] bg-[var(--pc-card)] px-5 py-4 grid grid-cols-2 gap-x-8 gap-y-3">
            {shown.map((f) => {
              const Icon = f.icon;
              return (
                <div key={f.label} className="flex items-start gap-2 min-w-0">
                  <Icon className="w-3.5 h-3.5 text-[var(--pc-text-subtle)] mt-0.5 shrink-0" />
                  <div className="min-w-0">
                    <div className="text-[11px] text-[var(--pc-text-subtle)]">{f.label}</div>
                    <div className="text-[12.5px] text-[var(--pc-text-primary)] mt-0.5 break-words">{f.value}</div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
        <SimpleList icon={Target} label="核心目标" items={doc.coreObjectives} />
        <SimpleList icon={ListChecks} label="关键要求" items={doc.keyRequirements} />
        {doc.fundInfo?.hasFund && (
          <div className="rounded-xl border border-[var(--pc-border)] bg-[var(--pc-card)] px-5 py-4">
            <h4 className="flex items-center gap-1.5 text-[12px] font-medium text-[var(--pc-text-primary)] mb-2"><Banknote className="w-3.5 h-3.5" />资金信息</h4>
            <div className="flex items-center gap-5 flex-wrap text-[12px] text-[var(--pc-text-secondary)]">
              {doc.fundInfo.totalAmount && <span>总额：<span className="text-[var(--pc-text-primary)]">{doc.fundInfo.totalAmount}</span></span>}
              {doc.fundInfo.fundSource && <span>来源：<span className="text-[var(--pc-text-primary)]">{doc.fundInfo.fundSource}</span></span>}
            </div>
            <SimpleList icon={null} label="资金用途" items={doc.fundInfo.fundUsage} />
          </div>
        )}
        {Array.isArray(doc.timeline) && doc.timeline.length > 0 && (
          <div className="rounded-xl border border-[var(--pc-border)] bg-[var(--pc-card)] px-5 py-4">
            <h4 className="flex items-center gap-1.5 text-[12px] font-medium text-[var(--pc-text-primary)] mb-3"><CalendarClock className="w-3.5 h-3.5" />时间节点</h4>
            <ol className="space-y-2.5">
              {doc.timeline.map((t, i) => (
                <li key={i} className="flex items-start gap-2.5 text-[12.5px]">
                  <span className="shrink-0 text-[var(--pc-text-subtle)] tabular-nums w-[92px]">{t.deadline}</span>
                  <span className="text-[var(--pc-text-primary)]">{t.event}</span>
                </li>
              ))}
            </ol>
          </div>
        )}
        {Array.isArray(doc.attachments) && doc.attachments.length > 0 && (
          <div className="rounded-xl border border-[var(--pc-border)] bg-[var(--pc-card)] px-5 py-4">
            <h4 className="flex items-center gap-1.5 text-[12px] font-medium text-[var(--pc-text-primary)] mb-2"><Paperclip className="w-3.5 h-3.5" />附件</h4>
            <div className="flex flex-wrap gap-2">
              {doc.attachments.map((a, i) => (
                <span key={i} className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-[var(--pc-item)] text-[11.5px] text-[var(--pc-text-secondary)]"><FileText className="w-3 h-3" />{a}</span>
              ))}
            </div>
          </div>
        )}
        {(doc.summary || summary) && (
          <div className="rounded-xl border border-[var(--pc-border)] bg-[var(--pc-card)] px-5 py-4">
            <h4 className="text-[12px] font-medium text-[var(--pc-text-primary)] mb-1.5">精要概述</h4>
            <p className="text-[12.5px] leading-relaxed text-[var(--pc-text-secondary)] whitespace-pre-wrap">{doc.summary || summary}</p>
          </div>
        )}
      </div>
    </>
  );
}

function SimpleList({ icon: Icon, label, items }: { icon: React.ElementType | null; label: string; items?: string[] }) {
  if (!Array.isArray(items) || items.length === 0) return null;
  return (
    <div className="rounded-xl border border-[var(--pc-border)] bg-[var(--pc-card)] px-5 py-4">
      <h4 className="flex items-center gap-1.5 text-[12px] font-medium text-[var(--pc-text-primary)] mb-2.5">
        {Icon && <Icon className="w-3.5 h-3.5 text-[var(--pc-text-subtle)]" />}{label}
      </h4>
      <ol className="space-y-2">
        {items.map((t, i) => (
          <li key={i} className="flex items-start gap-2.5 text-[12.5px] leading-relaxed text-[var(--pc-text-secondary)]">
            <span className="shrink-0 w-4 text-[11px] text-[var(--pc-text-subtle)] tabular-nums">{i + 1}.</span><span>{t}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function SectionIntro({ icon: Icon, title, desc }: { icon: React.ElementType; title: string; desc: string }) {
  return (
    <div className="flex items-start gap-2.5">
      <Icon className="w-4 h-4 text-[var(--pc-text-subtle)] mt-0.5 shrink-0" />
      <div>
        <h3 className="text-[13.5px] font-semibold text-[var(--pc-text-primary)]">{title}</h3>
        <p className="text-[11.5px] text-[var(--pc-text-subtle)] mt-0.5">{desc}</p>
      </div>
    </div>
  );
}
