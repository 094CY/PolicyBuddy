/**
 * 政策链传导分析 — 独立页面
 *
 * 核心功能：
 * 1. 多层级文件上传（2-6层）+ 可视化传导流图
 * 2. 分析结果：传导偏差 heatmap + 一致性良好项
 * 3. 偏差追问：对任意偏差继续深度 AI 分析
 * 4. actionList 本地状态追踪（待办/处理中/完成）
 * 5. 生成正式分析报告（Markdown → 可复制/导出）
 * 6. 导出整改清单 TXT
 */
import { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useAppStore } from '../stores/appStore';
import { CHAIN_TEMPLATES, CHAIN_MAX_LEVELS, getChainTemplate, type ChainType } from '../config/chainTemplates';
import { api } from '../utils/api';
import { isLocalModel, isModelReady, activeUsableModel, usableModels } from '../utils/model';
import type { PolicyChainResult, ChainGap, ChainActionItem } from '../types';
import {
  GitMerge,
  Upload,
  X,
  Plus,
  Trash2,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Loader2,
  Download,
  FileDown,
  MessageSquare,
  RotateCcw,
  ClipboardCheck,
  Circle,
  Clock,
  Cpu,
  Sparkles,
  BookOpen,
  Paperclip,
} from 'lucide-react';
import MarkdownContent from '../components/MarkdownContent';

// ── 工具函数 ─────────────────────────────────────────────────────

function riskBadge(level: 'high' | 'medium' | 'low', score: number) {
  const cfg = {
    high: { label: '高风险', cls: 'bg-red-500/15 text-red-500 border-red-500/30' },
    medium: { label: '中风险', cls: 'bg-amber-500/15 text-amber-500 border-amber-500/30' },
    low: { label: '低风险', cls: 'bg-[var(--pc-accent)]/15 text-[var(--pc-text-primary)] border-[var(--pc-border)]' },
  }[level];
  return (
    <span className={`text-[11px] font-semibold px-2.5 py-1 rounded-full border ${cfg.cls}`}>
      {cfg.label} · {score}分
    </span>
  );
}

function severityColor(s: string) {
  if (s === 'critical') return { bar: 'bg-red-500', bg: 'bg-red-500/6', border: 'border-l-red-500', badge: 'bg-red-500/10 text-red-500' };
  if (s === 'warning') return { bar: 'bg-amber-500', bg: 'bg-amber-500/6', border: 'border-l-amber-500', badge: 'bg-amber-500/10 text-amber-500' };
  return { bar: 'bg-blue-500', bg: 'bg-blue-500/6', border: 'border-l-blue-500', badge: 'bg-blue-500/10 text-blue-500' };
}

function severityLabel(s: string) {
  if (s === 'critical') return '严重';
  if (s === 'warning') return '警告';
  return '提示';
}

function actionStatusCfg(status: ChainActionItem['status']) {
  const map = {
    pending: { label: '待处理', icon: Circle, cls: 'text-[var(--pc-text-subtle)]' },
    doing: { label: '处理中', icon: Clock, cls: 'text-amber-500' },
    done: { label: '已完成', icon: CheckCircle2, cls: 'text-[var(--pc-text-primary)]' },
  };
  return map[status] || map.pending;
}

// ── 传导流图（可视化层级链） ─────────────────────────────────────
function ChainFlowMap({
  levelNames,
  gaps,
}: {
  levelNames: string[];
  gaps: ChainGap[];
}) {
  if (levelNames.length < 2) return null;

  return (
    <div className="flex items-center gap-2 flex-wrap py-2">
      {levelNames.map((name, i) => {
        const related = gaps.filter((g) => g.fromLevel === name || g.toLevel === name);
        const dot = related.some((g) => g.severity === 'critical') ? 'bg-[var(--pc-danger)]'
          : related.some((g) => g.severity === 'warning') ? 'bg-amber-500' : 'bg-[var(--pc-success)]';
        return (
          <div key={i} className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[var(--pc-border)] bg-[var(--pc-item)] text-[11.5px] font-medium text-[var(--pc-text-primary)] whitespace-nowrap">
              <span className={`w-1.5 h-1.5 rounded-full ${dot}`} />{name}
            </span>
            {i < levelNames.length - 1 && <span className="text-[12px] text-[var(--pc-text-subtle)]">→</span>}
          </div>
        );
      })}
    </div>
  );

}

// ── 追问弹窗 ─────────────────────────────────────────────────────
function DrilldownModal({
  gap,
  levelNames,
  params,
  onClose,
}: {
  gap: ChainGap;
  levelNames: string[];
  params: Record<string, unknown>;
  onClose: () => void;
}) {
  const { addNotification } = useAppStore();
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [analysis, setAnalysis] = useState('');
  const sc = severityColor(gap.severity);

  const handleAsk = async () => {
    setLoading(true);
    try {
      const res = await api.chainDrilldown({ gap, levelNames, params, question: question || undefined });
      setAnalysis(res.analysis);
    } catch (err) {
      addNotification({ title: '追问失败', body: err instanceof Error ? err.message : '未知错误', type: 'error' });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-end bg-black/40 p-4" onClick={onClose}>
      <div
        className="w-full max-w-lg bg-[var(--pc-card)] border border-[var(--pc-border)] rounded-2xl shadow-2xl flex flex-col max-h-[85vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 头部 */}
        <div className="flex items-start justify-between p-4 border-b border-[var(--pc-border)]">
          <div>
            <div className="flex items-center gap-2 mb-1">
              <MessageSquare className="w-4 h-4 text-[var(--pc-accent)]" />
              <span className="text-[13px] font-semibold text-[var(--pc-text-primary)]">偏差深度追问</span>
            </div>
            <div className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border-l-2 ${sc.border} ${sc.bg} mt-1`}>
              <span className={`text-[11px] font-medium px-1.5 py-0.5 rounded ${sc.badge}`}>{severityLabel(gap.severity)}</span>
              <span className="text-[11px] text-[var(--pc-text-primary)]">{gap.fromLevel} → {gap.toLevel}</span>
              <span className="text-[11px] text-[var(--pc-text-muted)]">· {gap.type}</span>
            </div>
            <p className="text-[11px] text-[var(--pc-text-secondary)] mt-1.5 leading-relaxed">{gap.description}</p>
          </div>
          <button onClick={onClose} className="p-1 rounded-md text-[var(--pc-text-subtle)] hover:bg-[var(--pc-hover)]">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 追问输入 */}
        <div className="p-4 border-b border-[var(--pc-border)]">
          <textarea
            className="w-full px-3 py-2 bg-[var(--pc-item)] border border-[var(--pc-border)] rounded-lg text-[12px] text-[var(--pc-text-primary)] focus:outline-none focus:border-[var(--pc-accent)]/60 resize-none"
            rows={2}
            placeholder="输入追问内容（或直接点击分析，使用默认追问）"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
          />
          <button
            onClick={handleAsk}
            disabled={loading}
            className="mt-2 w-full flex items-center justify-center gap-2 px-4 py-2 bg-[var(--pc-accent)] text-[var(--pc-text-inverse)] text-[12px] font-medium rounded-lg hover:opacity-90 disabled:opacity-50 transition-opacity"
          >
            {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
            {loading ? 'AI 分析中...' : '深度分析'}
          </button>
        </div>

        {/* 分析结果 */}
        {analysis && (
          <div className="flex-1 overflow-y-auto p-4">
            <MarkdownContent text={analysis} />
          </div>
        )}
      </div>
    </div>
  );
}

// ── 主页面 ───────────────────────────────────────────────────────
export default function PolicyChainPage() {
  const { settings, setActiveModel, addTask, addNotification, homeUIState, activeTaskId, addLocalKnowledge } = useAppStore();
  const currentUser = useAppStore((s) => s.currentUser);

  // 模型选择
  const [showModelMenu, setShowModelMenu] = useState(false);
  const modelMenuRef = useRef<HTMLDivElement>(null);
  const [menuPos, setMenuPos] = useState<{ bottom: number; right: number } | null>(null);
  const menuDropdownRef = useRef<HTMLDivElement>(null);

  /* 模型下拉菜单位置（portal 定位） */
  useEffect(() => {
    if (showModelMenu && modelMenuRef.current) {
      const rect = modelMenuRef.current.getBoundingClientRect();
      setMenuPos({
        bottom: window.innerHeight - rect.top + 4,
        right: window.innerWidth - rect.right,
      });
    } else {
      setMenuPos(null);
    }
  }, [showModelMenu]);

  /* 点击外部关闭模型菜单 */
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      const target = e.target as Node;
      const insideBtn = modelMenuRef.current && modelMenuRef.current.contains(target);
      const insideDropdown = menuDropdownRef.current && menuDropdownRef.current.contains(target);
      if (!insideBtn && !insideDropdown) {
        setShowModelMenu(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  /** 链路模板：默认 3 环，切换模板保留已选文件、只替换环节名称 */
  const [chainType, setChainType] = useState<ChainType>('admin');
  const template = getChainTemplate(chainType);
  const [chainFiles, setChainFiles] = useState<Array<{ file: File | null; label: string }>>(
    () => getChainTemplate('admin').levels.map((label) => ({ file: null, label }))
  );
  const applyTemplate = (id: ChainType) => {
    setChainType(id);
    const t = getChainTemplate(id);
    setChainFiles((prev) => t.levels.map((label, i) => ({ file: prev[i]?.file || null, label })));
  };
  const addLevel = () => setChainFiles((prev) => [...prev, { file: null, label: `环节 ${prev.length + 1}` }]);

  // 分析状态 — 优先从 store 恢复历史
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<PolicyChainResult | null>(
    activeTaskId && homeUIState.chainResult ? homeUIState.chainResult as PolicyChainResult : null
  );

  // 追问
  const [drilldownGap, setDrilldownGap] = useState<ChainGap | null>(null);

  // 报告生成
  const [reportLoading, setReportLoading] = useState(false);
  const [report, setReport] = useState<string | null>(null);
  const [showReport, setShowReport] = useState(false);

  // 偏差展开状态
  const [expandedGaps, setExpandedGaps] = useState<Set<string>>(new Set());

  // actionList 本地状态（覆盖result中的status）
  const [actionStatuses, setActionStatuses] = useState<Record<string, ChainActionItem['status']>>({});

  // 监听 store 中 chainResult 变化（用于页面已挂载时点击历史记录刷新）
  useEffect(() => {
    if (homeUIState.chainResult) {
      // 有结果：恢复任务记录的分析结果
      setResult(homeUIState.chainResult as PolicyChainResult);
      setReport(null);
      setActionStatuses({});
    } else {
      // chainResult 为 null：无论 activeTaskId 是否为 null，都清空 result 回到上传页
      // 这样点击"政策链"主菜单时，能从结果页正确切回空白上传页
      setResult(null);
      setReport(null);
      setActionStatuses({});
      setError(null);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [homeUIState.chainResult, activeTaskId]);

  const activeModel = activeUsableModel(settings);
  const hasApiKey = Boolean(activeModel?.apiKey?.trim())
    || Boolean(activeModel?.apiEndpoint?.includes('localhost') || activeModel?.apiEndpoint?.includes('127.0.0.1'));

  const params = {
    apiKey: activeModel?.apiKey || '',
    apiEndpoint: activeModel?.apiEndpoint || '',
    model: activeModel?.model || '',
  };

  const validFiles = chainFiles.filter((cf) => cf.file !== null);
  const levelNames = validFiles.map((cf) => cf.label);

  // ── 分析 ──────────────────────────────────────────────────────
  const handleAnalyze = async () => {
    if (validFiles.length < 2) { setError('请至少上传2个层级的政策文件'); return; }
    if (!hasApiKey) { setError('请先在系统设置中配置 API Key'); return; }

    setLoading(true);
    setError(null);
    setResult(null);
    setReport(null);
    setActionStatuses({});

    try {
      const files = validFiles.map((cf) => cf.file as File);
      const resp = await api.analyzeChainFiles(files, levelNames, params, chainType);
      const resultData = resp.result as PolicyChainResult;
      resultData.levelNames = levelNames;
      resultData.createdAt = new Date().toISOString();
      setResult(resultData);

      // 默认展开所有 critical 偏差
      const critIds = new Set(resultData.transmissionGaps.filter((g) => g.severity === 'critical').map((g) => g.id));
      setExpandedGaps(critIds);

      // 保存为任务记录（本地 + 后端归档，跨设备可见）
      const newTask = {
        id: `chain_${Date.now()}`,
        taskType: 'chain' as const,
        fileName: `政策链分析（${template.label}：${levelNames.join(' → ')}）`,
        scene: 'chain',
        status: 'completed' as const,
        progress: 100,
        chainData: resultData as unknown as Record<string, unknown>,
        createdAt: new Date().toISOString(),
        createdBy: currentUser?.name || '',
      };
      addTask(newTask);
      useAppStore.getState().archiveTaskToBackend(newTask);
    } catch (err) {
      setError(err instanceof Error ? err.message : '分析失败');
    } finally {
      setLoading(false);
    }
  };

  // ── 生成正式报告 ──────────────────────────────────────────────
  const handleGenerateReport = async () => {
    if (!result) return;
    setReportLoading(true);
    try {
      const res = await api.chainReport({ result, levelNames: result.levelNames || levelNames, params });
      setReport(res.report);
      setShowReport(true);
    } catch (err) {
      addNotification({ title: '报告生成失败', body: err instanceof Error ? err.message : '未知错误', type: 'error' });
    } finally {
      setReportLoading(false);
    }
  };

  // ── 导出整改清单（Word） ──────────────────────────────────────
  const handleExportChecklist = () => {
    if (!result) return;
    const levelLabel = (result.levelNames || levelNames).join(' → ');
    const gaps = result.transmissionGaps.map((g, i) =>
      `<p style="margin:6px 0"><b>${i + 1}. 【${severityLabel(g.severity)}】</b> ${g.fromLevel}→${g.toLevel}（${g.type}）<br/>${g.description}${g.policyBasis ? `<br/><span style="color:#666">依据：${g.policyBasis}</span>` : ''}</p>`
    ).join('');
    const suggestions = result.suggestions.sort((a, b) => a.priority - b.priority).map((s, i) =>
      `<p style="margin:6px 0">${i + 1}. [${s.level}] ${s.content}</p>`
    ).join('');
    const actions = result.actionList.map((a, i) => {
      const st = actionStatuses[a.id] || a.status || 'pending';
      const stLabel = st === 'done' ? '已完成' : st === 'doing' ? '处理中' : '待处理';
      return `<tr style="border-bottom:1px solid #eee"><td style="padding:4px 8px">${i + 1}</td><td style="padding:4px 8px">${a.content}</td><td style="padding:4px 8px">${a.responsible}</td><td style="padding:4px 8px">${a.deadline}</td><td style="padding:4px 8px">${stLabel}</td></tr>`;
    }).join('');
    const html = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40"><head><meta charset="utf-8"><title>政策链整改清单</title></head><body style="font-family:SimSun,serif;font-size:12pt;margin:2cm">
      <h1 style="text-align:center;font-size:16pt">政策链传导整改清单</h1>
      <p>生成时间：${new Date().toLocaleString('zh-CN')}</p>
      <p>政策链：${levelLabel}</p>
      <p>风险等级：${result.riskLevel === 'high' ? '高风险' : result.riskLevel === 'medium' ? '中风险' : '低风险'}（${result.riskScore}分）</p>
      <h2>一、传导偏差（共${result.transmissionGaps.length}处）</h2>${gaps}
      <h2>二、整改建议</h2>${suggestions}
      <h2>三、行动计划</h2>
      <table style="width:100%;border-collapse:collapse;border:1px solid #ccc">
        <thead><tr style="background:#f0f0f0"><th style="padding:4px 8px">序号</th><th style="padding:4px 8px">任务</th><th style="padding:4px 8px">责任单位</th><th style="padding:4px 8px">截止日期</th><th style="padding:4px 8px">状态</th></tr></thead>
        <tbody>${actions}</tbody>
      </table>
    </body></html>`;
    const blob = new Blob(['\ufeff' + html], { type: 'application/msword;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `政策链整改清单_${new Date().toISOString().slice(0, 10)}.doc`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const toggleGap = (id: string) => {
    setExpandedGaps((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const cycleActionStatus = (id: string, current: ChainActionItem['status']) => {
    const order: ChainActionItem['status'][] = ['pending', 'doing', 'done'];
    const next = order[(order.indexOf(current) + 1) % order.length];
    setActionStatuses((prev) => ({ ...prev, [id]: next }));
  };

  // ─────────────────────────────────────────────────────────────
  return (
    <div
      className={
        result
          ? 'space-y-4 max-w-full px-2'
          // 上传态：在主区域内垂直居中（min-h-full 让容器至少撑满主区域，
          // 内容低时居中展示，高时能正常滚动）
          : 'min-h-full max-w-4xl mx-auto flex flex-col justify-center space-y-4 py-6'
      }
    >

      {/* ── 一行式页头：无 Hero 图标、无横线 ── */}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-baseline gap-2.5 min-w-0">
          <h1 className="text-[14px] font-semibold text-[var(--pc-text-primary)] shrink-0">政策链传导分析</h1>
          <span className="text-[11px] text-[var(--pc-text-subtle)] truncate">{template.hint} · 识别环节间的偏差、缺失与责任断点</span>
        </div>
        {result && (
          <div className="flex items-center gap-1.5">
            <button onClick={handleExportChecklist}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] text-[var(--pc-text-subtle)] hover:text-[var(--pc-text-primary)] hover:bg-[var(--pc-hover)] transition-colors">
              <ClipboardCheck className="w-3.5 h-3.5" />导出整改清单
            </button>
            <button onClick={handleGenerateReport} disabled={reportLoading}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] text-[var(--pc-text-subtle)] hover:text-[var(--pc-text-primary)] hover:bg-[var(--pc-hover)] transition-colors disabled:opacity-50">
              {reportLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileDown className="w-3.5 h-3.5" />}
              {reportLoading ? '生成中...' : '生成正式报告'}
            </button>
          </div>
        )}
      </div>

      {!result && (
        <>
        <div className="rounded-2xl border border-[var(--pc-border)] bg-[var(--pc-card)] pc-shadow overflow-hidden">
          {activeTaskId && !homeUIState.chainResult && (
            <div className="mx-5 mt-4 px-3 py-2 rounded-lg bg-amber-500/8 flex items-center gap-2">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0" />
              <span className="text-[12px] text-amber-600">该任务记录的分析数据因版本升级未能保留，请重新上传文件进行分析</span>
            </div>
          )}

          {/* 链路模板：与工作区模式同款柔和分段控件 */}
          <div className="px-5 pt-4 pb-2">
            <div className="inline-flex items-center gap-1 p-1 rounded-full bg-[var(--pc-item)] border border-[var(--pc-border)] flex-wrap">
              {CHAIN_TEMPLATES.map((t) => (
                <button key={t.id} onClick={() => applyTemplate(t.id)}
                  className={`px-3 py-1.5 rounded-full text-[11.5px] transition-all ${
                    chainType === t.id
                      ? 'bg-[var(--pc-card)] text-[var(--pc-text-primary)] font-medium border border-[var(--pc-border)] shadow-sm'
                      : 'text-[var(--pc-text-subtle)] hover:text-[var(--pc-text-primary)] border border-transparent'
                  }`}>
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          {/* 环节行：浅底紧凑行，不用虚线大框与层层描边 */}
          <div className="px-5 pb-2 space-y-1.5">
            {chainFiles.map((cf, idx) => (
              <div key={idx} className="flex items-center gap-2 px-3 py-2 rounded-lg bg-[var(--pc-item)]">
                <span className="shrink-0 w-5 h-5 rounded-full bg-[var(--pc-card)] border border-[var(--pc-border)] flex items-center justify-center text-[10px] text-[var(--pc-text-subtle)]">{idx + 1}</span>
                <input
                  type="text" value={cf.label}
                  onChange={(e) => setChainFiles((prev) => prev.map((item, i) => i === idx ? { ...item, label: e.target.value } : item))}
                  className="w-[104px] shrink-0 px-2 py-1 rounded-md bg-[var(--pc-card)] border border-[var(--pc-border)] text-[11.5px] text-[var(--pc-text-primary)] focus:outline-none focus:border-[var(--pc-accent)]"
                />
                <label className="flex-1 min-w-0 flex items-center gap-1.5 cursor-pointer text-[11.5px] text-[var(--pc-text-subtle)] hover:text-[var(--pc-text-primary)]">
                  <input type="file" accept=".pdf,.doc,.docx,.txt,.md" className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0] || null;
                      setChainFiles((prev) => prev.map((item, i) => i === idx ? { ...item, file } : item));
                      e.target.value = '';
                    }} />
                  <Upload className="w-3 h-3 shrink-0" />
                  <span className={`truncate ${cf.file ? 'text-[var(--pc-accent)]' : ''}`}>
                    {cf.file ? cf.file.name : '选择文件（PDF / Word / TXT）'}
                  </span>
                  {cf.file && <span className="shrink-0 text-[10px] text-[var(--pc-text-subtle)]">{(cf.file.size / 1024).toFixed(0)}KB</span>}
                </label>
                {cf.file ? (
                  <button onClick={() => setChainFiles((prev) => prev.map((item, i) => i === idx ? { ...item, file: null } : item))}
                    className="p-1 rounded-md text-[var(--pc-text-subtle)] hover:text-[var(--pc-danger)] hover:bg-[var(--pc-danger-soft)] shrink-0" title="清除文件">
                    <X className="w-3.5 h-3.5" />
                  </button>
                ) : chainFiles.length > 2 ? (
                  <button onClick={() => setChainFiles((prev) => prev.filter((_, i) => i !== idx))}
                    className="p-1 rounded-md text-[var(--pc-text-subtle)] hover:text-[var(--pc-danger)] hover:bg-[var(--pc-danger-soft)] shrink-0" title="移除环节">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                ) : <span className="w-5 shrink-0" />}
              </div>
            ))}
            {chainFiles.length < CHAIN_MAX_LEVELS && (
              <button onClick={addLevel} className="flex items-center gap-1.5 text-[11px] text-[var(--pc-text-subtle)] hover:text-[var(--pc-accent)] transition-colors px-1 pt-1">
                <Plus className="w-3.5 h-3.5" />添加环节（最多{CHAIN_MAX_LEVELS}环）
              </button>
            )}
          </div>

          {/* 一行文字链，不再堆胶囊与箭头图标 */}
          <div className="px-5 pb-2 text-[11px] text-[var(--pc-text-subtle)]">
            {validFiles.length >= 2
              ? `${levelNames.join(' → ')} · 共 ${validFiles.length} 环，按「${template.label}」视角分析`
              : `当前 ${chainFiles.length} 环 · 至少选择 2 个文件 · ${template.hint}`}
          </div>

          {error && (
            <div className="px-5 pb-2">
              <p className="text-[11.5px] text-[var(--pc-danger)] bg-[var(--pc-danger-soft)] px-3 py-2 rounded-lg flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />{error}
              </p>
            </div>
          )}

          {/* 统一底部工具栏：模型 + 开始分析，卡片内无横线 */}
          <div className="px-4 pb-3 pt-1 flex items-center gap-2">
            {/* 模型选择 */}
            <div className="relative" ref={modelMenuRef}>
              <button
                onClick={() => setShowModelMenu((v) => !v)}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] text-[var(--pc-text-subtle)] hover:text-[var(--pc-text-primary)] hover:bg-[var(--pc-hover)] transition-colors"
              >
                <Cpu className="w-3 h-3" />
                <span className="max-w-[120px] truncate">{activeModel?.name || '未配置'}</span>
                {isModelReady(activeModel) ? (
                  <span className="w-1.5 h-1.5 rounded-full bg-[var(--pc-accent)]" title="已配置" />
                ) : (
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-500" title="未配置 API Key" />
                )}
                <ChevronDown className="w-3 h-3" />
              </button>
              {showModelMenu && menuPos && createPortal(
                <div
                  ref={menuDropdownRef}
                  className="fixed z-[9999] w-64 max-h-64 overflow-y-auto bg-[var(--pc-card)] border border-[var(--pc-border)] rounded-lg shadow-2xl py-1 scrollbar-thin"
                  style={{ bottom: menuPos.bottom, right: menuPos.right }}
                  onMouseDown={(e) => e.stopPropagation()}
                >
                  {(() => {
                    const enabledModels = usableModels(settings);
                    const cloud = enabledModels.filter((em) => !isLocalModel(em.model));
                    const local = enabledModels.filter((em) => isLocalModel(em.model));
                    return (
                      <>
                        {cloud.length > 0 && (
                          <>
                            {cloud.map(({ model: m, index: i }) => (
                              <button
                                key={i}
                                onClick={() => { setActiveModel(i); setShowModelMenu(false); }}
                                className={`w-full flex items-center gap-2 px-3 py-2 text-[12px] transition-colors ${
                                  i === settings.activeModelIndex
                                    ? 'text-[var(--pc-accent)] bg-[var(--pc-accent-soft)]'
                                    : 'text-[var(--pc-text-primary)] hover:bg-[var(--pc-hover)]'
                                }`}
                              >
                                <CheckCircle2 className={`w-3.5 h-3.5 shrink-0 ${i === settings.activeModelIndex ? 'opacity-100' : 'opacity-0'}`} />
                                <span className="font-medium truncate">{m.name}</span>
                              </button>
                            ))}
                          </>
                        )}
                        {cloud.length > 0 && local.length > 0 && <div className="border-t border-[var(--pc-border)] my-1" />}
                        {local.length > 0 && (
                          <>
                            {local.map(({ model: m, index: i }) => (
                              <button
                                key={i}
                                onClick={() => { setActiveModel(i); setShowModelMenu(false); }}
                                className={`w-full flex items-center gap-2 px-3 py-2 text-[12px] transition-colors ${
                                  i === settings.activeModelIndex
                                    ? 'text-[var(--pc-accent)] bg-[var(--pc-accent-soft)]'
                                    : 'text-[var(--pc-text-primary)] hover:bg-[var(--pc-hover)]'
                                }`}
                              >
                                <CheckCircle2 className={`w-3.5 h-3.5 shrink-0 ${i === settings.activeModelIndex ? 'opacity-100' : 'opacity-0'}`} />
                                <span className="font-medium truncate">{m.name}</span>
                              </button>
                            ))}
                          </>
                        )}
                        {cloud.length === 0 && local.length === 0 && (
                          <div className="px-3 py-3 text-[12px] text-[var(--pc-text-subtle)]">未配置模型</div>
                        )}
                      </>
                    );
                  })()}
                </div>,
                document.body
              )}
            </div>
            <button onClick={handleAnalyze} disabled={loading || validFiles.length < 2 || !hasApiKey}
              className="ml-auto shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium bg-[var(--pc-accent)] text-[var(--pc-text-inverse)] disabled:opacity-40 disabled:cursor-not-allowed hover:opacity-90 transition-opacity">
              {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <GitMerge className="w-3.5 h-3.5" />}
              {loading ? '分析中...' : '开始传导分析'}
            </button>
          </div>
        </div>
        <p className="text-center text-[10px] text-[var(--pc-text-subtle)] -mt-1">AI 生成内容仅供参考，请核实重要信息</p>
        </>
      )}

      {/* ── 分析结果 ── */}
      {result && (
        <div className="space-y-4">
          {/* 结果顶栏 */}
          <div className="bg-[var(--pc-card)] border border-[var(--pc-border)] rounded-2xl px-5 py-4">
            <div className="flex items-start justify-between mb-3">
              <div className="flex items-center gap-3">
                <GitMerge className="w-4 h-4 text-violet-500" />
                <span className="text-[14px] font-semibold text-[var(--pc-text-primary)]">传导分析结果</span>
                {riskBadge(result.riskLevel, result.riskScore)}
              </div>
              <button
                onClick={() => { setResult(null); setReport(null); setActionStatuses({}); }}
                className="flex items-center gap-1 px-2.5 py-1 text-[11px] text-[var(--pc-text-subtle)] hover:text-[var(--pc-text-primary)] hover:bg-[var(--pc-hover)] rounded-lg transition-colors"
              >
                <RotateCcw className="w-3 h-3" /> 重新分析
              </button>
            </div>

            {/* 传导流图 */}
            <ChainFlowMap levelNames={result.levelNames || levelNames} gaps={result.transmissionGaps} />

            {/* 摘要 */}
            <p className="text-[12px] text-[var(--pc-text-secondary)] leading-relaxed mt-3 pt-3 border-t border-[var(--pc-border)]">
              {result.chainSummary}
            </p>

            {/* 统计数字 */}
            <div className="flex items-center gap-4 mt-3 pt-3 border-t border-[var(--pc-border)]">
              <div className="text-center">
                <div className="text-[18px] font-bold text-red-500">{result.transmissionGaps.filter((g) => g.severity === 'critical').length}</div>
                <div className="text-[11px] text-[var(--pc-text-subtle)]">严重偏差</div>
              </div>
              <div className="text-center">
                <div className="text-[18px] font-bold text-amber-500">{result.transmissionGaps.filter((g) => g.severity === 'warning').length}</div>
                <div className="text-[11px] text-[var(--pc-text-subtle)]">警告偏差</div>
              </div>
              <div className="text-center">
                <div className="text-[18px] font-bold text-blue-500">{result.transmissionGaps.filter((g) => g.severity === 'info').length}</div>
                <div className="text-[11px] text-[var(--pc-text-subtle)]">提示偏差</div>
              </div>
              <div className="w-px h-8 bg-[var(--pc-border)]" />
              <div className="text-center">
                <div className="text-[18px] font-bold text-[var(--pc-text-primary)]">{result.alignedPoints.length}</div>
                <div className="text-[11px] text-[var(--pc-text-subtle)]">传导一致项</div>
              </div>
              <div className="text-center">
                <div className="text-[18px] font-bold text-[var(--pc-accent)]">{result.suggestions.length}</div>
                <div className="text-[11px] text-[var(--pc-text-subtle)]">整改建议</div>
              </div>
            </div>
          </div>

          {/* 传导偏差列表 - 扁平化无边框 */}
          {result.transmissionGaps.length > 0 && (
            <div className="bg-[var(--pc-item)] rounded-xl overflow-hidden">
              <div className="px-4 py-2.5 bg-[var(--pc-card)] flex items-center justify-between">
                <span className="text-[12px] font-semibold text-[var(--pc-text-primary)]">传导偏差</span>
                <span className="text-[11px] text-[var(--pc-text-subtle)]">{result.transmissionGaps.length} 处</span>
              </div>
              <div className="divide-y divide-[var(--pc-border)]/30">
                {result.transmissionGaps.map((gap) => {
                  const sc = severityColor(gap.severity);
                  const expanded = expandedGaps.has(gap.id);
                  return (
                    <div key={gap.id} className="bg-[var(--pc-card)]">
                      <div
                        role="button" tabIndex={0}
                        onClick={() => toggleGap(gap.id)}
                        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleGap(gap.id); } }}
                        className="w-full flex items-center gap-3 px-4 py-2.5 hover:bg-[var(--pc-hover)] transition-colors text-left cursor-pointer"
                      >
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className={`text-[9px] font-medium px-1.5 py-0.5 rounded ${sc.badge}`}>{severityLabel(gap.severity)}</span>
                            <span className="text-[11px] font-medium text-[var(--pc-text-primary)]">{gap.fromLevel} → {gap.toLevel}</span>
                            <span className="text-[9px] text-[var(--pc-text-muted)] bg-[var(--pc-item)] px-1.5 py-0.5 rounded">{gap.type}</span>
                          </div>
                          <p className="text-[11px] text-[var(--pc-text-secondary)] mt-1 leading-snug line-clamp-1">{gap.description}</p>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            onClick={(e) => { e.stopPropagation(); setDrilldownGap(gap); }}
                            className="flex items-center gap-1 px-2 py-1 rounded-md text-[9px] text-[var(--pc-accent)] hover:bg-[var(--pc-accent-soft)] transition-colors"
                          >
                            <MessageSquare className="w-3 h-3" />追问
                          </button>
                          {expanded ? <ChevronUp className="w-3.5 h-3.5 text-[var(--pc-text-subtle)]" /> : <ChevronDown className="w-3.5 h-3.5 text-[var(--pc-text-subtle)]" />}
                        </div>
                      </div>
                      {expanded && (
                        <div className="px-4 pb-2.5 pt-0 space-y-1">
                          <p className="text-[11px] text-[var(--pc-text-primary)] leading-relaxed">{gap.description}</p>
                          {gap.policyBasis && (
                            <p className="inline-flex items-center gap-1 text-[11px] text-[var(--pc-text-subtle)]"><Paperclip className="w-3 h-3" />上位政策依据：{gap.policyBasis}</p>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* 传导一致项 + 整改建议 并排 */}
          {(result.alignedPoints.length > 0 || result.suggestions.length > 0) && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* 传导一致项 */}
              {result.alignedPoints.length > 0 && (
                <div className="bg-[var(--pc-card)] border border-[var(--pc-border)] rounded-2xl overflow-hidden">
                  <div className="px-4 py-2.5 border-b border-[var(--pc-border)]">
                    <span className="text-[13px] font-semibold text-[var(--pc-text-primary)]">传导一致项</span>
                    <span className="text-[11px] text-[var(--pc-text-subtle)] ml-2">{result.alignedPoints.length} 项</span>
                  </div>
                  <ul className="px-4 py-3 space-y-1.5 max-h-[300px] overflow-y-auto">
                    {result.alignedPoints.map((pt, i) => (
                      <li key={i} className="flex items-start gap-2 text-[12px] text-[var(--pc-text-secondary)]">
                        <CheckCircle2 className="w-3.5 h-3.5 text-[var(--pc-text-primary)] mt-0.5 shrink-0" />{pt}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* 整改建议 */}
              {result.suggestions.length > 0 && (
                <div className="bg-[var(--pc-card)] border border-[var(--pc-border)] rounded-2xl overflow-hidden">
                  <div className="px-4 py-2.5 border-b border-[var(--pc-border)]">
                    <span className="text-[13px] font-semibold text-[var(--pc-text-primary)]">整改建议</span>
                    <span className="text-[11px] text-[var(--pc-text-subtle)] ml-2">按优先级排序</span>
                  </div>
                  <div className="px-4 py-3 space-y-2 max-h-[300px] overflow-y-auto">
                    {result.suggestions.sort((a, b) => a.priority - b.priority).map((s) => (
                      <div key={s.id} className="flex items-start gap-2.5">
                        <span className="shrink-0 w-5 h-5 rounded-full bg-[var(--pc-accent-soft)] text-[var(--pc-accent)] text-[11px] flex items-center justify-center font-bold mt-0.5">
                          {s.priority}
                        </span>
                        <div className="flex-1">
                          <span className="text-[11px] font-medium text-[var(--pc-accent)]">[{s.level}]</span>
                          <span className="text-[12px] text-[var(--pc-text-primary)] ml-1">{s.content}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* 行动计划 */}
          {result.actionList.length > 0 && (
            <div className="bg-[var(--pc-card)] border border-[var(--pc-border)] rounded-2xl overflow-hidden">
              <div className="px-5 py-3 border-b border-[var(--pc-border)] flex items-center justify-between">
                <span className="text-[13px] font-semibold text-[var(--pc-text-primary)]">行动计划</span>
                <span className="text-[11px] text-[var(--pc-accent)] bg-[var(--pc-accent-soft)] px-2 py-0.5 rounded-full">点击左侧圆圈或状态标签可切换进度</span>
              </div>
              <div className="divide-y divide-[var(--pc-border)]/50">
                {result.actionList.map((action) => {
                  const currentStatus = actionStatuses[action.id] || action.status || 'pending';
                  const cfg = actionStatusCfg(currentStatus);
                  const StatusIcon = cfg.icon;
                  return (
                    <div key={action.id} className="flex items-center gap-3 px-5 py-3">
                      <button
                        onClick={() => cycleActionStatus(action.id, currentStatus)}
                        className={`shrink-0 p-0.5 rounded-full transition-colors ${cfg.cls} hover:scale-110`}
                        title={`当前：${cfg.label}，点击切换`}
                      >
                        <StatusIcon className="w-4 h-4" />
                      </button>
                      <div className="flex-1 min-w-0">
                        <p className={`text-[12px] leading-relaxed ${currentStatus === 'done' ? 'line-through text-[var(--pc-text-subtle)]' : 'text-[var(--pc-text-primary)]'}`}>
                          {action.content}
                        </p>
                        <div className="flex items-center gap-3 mt-0.5">
                          <span className="text-[11px] text-[var(--pc-text-subtle)]">责任：{action.responsible}</span>
                          <span className="text-[11px] text-[var(--pc-text-subtle)]">截止：{action.deadline}</span>
                        </div>
                      </div>
                      <button
                        onClick={() => cycleActionStatus(action.id, currentStatus)}
                        className={`text-[11px] px-2 py-0.5 rounded-full shrink-0 cursor-pointer transition-opacity hover:opacity-70 ${
                          currentStatus === 'done' ? 'bg-[var(--pc-accent-soft)] text-[var(--pc-text-primary)]' :
                          currentStatus === 'doing' ? 'bg-amber-500/10 text-amber-500' :
                          'bg-[var(--pc-item)] text-[var(--pc-text-subtle)] border border-[var(--pc-border)]'
                        }`}
                        title="点击切换状态：待处理→处理中→已完成"
                      >
                        {cfg.label} ›
                      </button>
                    </div>
                  );
                })}
              </div>
              {/* 进度汇总 */}
              <div className="px-5 py-2.5 border-t border-[var(--pc-border)] bg-[var(--pc-item)]">
                <div className="flex items-center gap-4 text-[11px] text-[var(--pc-text-subtle)]">
                  {['pending', 'doing', 'done'].map((s) => {
                    const count = result.actionList.filter((a) => (actionStatuses[a.id] || a.status || 'pending') === s).length;
                    const cfg = actionStatusCfg(s as ChainActionItem['status']);
                    return <span key={s} className={cfg.cls}>{cfg.label} {count}</span>;
                  })}
                  <div className="flex-1 h-1.5 bg-[var(--pc-border)] rounded-full overflow-hidden ml-2">
                    <div
                      className="h-full bg-[var(--pc-accent)] rounded-full transition-all"
                      style={{
                        width: `${(result.actionList.filter((a) => (actionStatuses[a.id] || a.status || 'pending') === 'done').length / result.actionList.length) * 100}%`,
                      }}
                    />
                  </div>
                  <span>
                    {result.actionList.filter((a) => (actionStatuses[a.id] || a.status || 'pending') === 'done').length}/{result.actionList.length} 完成
                  </span>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── 正式报告弹窗 ── */}
      {showReport && report && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-3xl bg-[var(--pc-card)] border border-[var(--pc-border)] rounded-2xl shadow-2xl flex flex-col max-h-[85vh]">
            <div className="flex items-center justify-between px-5 py-4 border-b border-[var(--pc-border)]">
              <div className="flex items-center gap-2">
                <BookOpen className="w-4 h-4 text-[var(--pc-accent)]" />
                <span className="text-[14px] font-semibold text-[var(--pc-text-primary)]">政策链传导合规分析报告</span>
              </div>
              <div className="flex items-center gap-2">
                {/* 存入知识库 */}
                <button
                  onClick={async () => {
                    const now = new Date().toISOString().slice(0, 10);
                    const title = `政策链分析报告_${now}`;
                    const tempId = `chainrpt_${Date.now()}`;
                    const item = { id: tempId, category: '分析报告', title, content: report!, source: '政策链分析', updatedAt: now, scope: 'personal' as const };
                    try {
                      const saved = await api.createKnowledge(item) as { id?: string };
                      addLocalKnowledge({ ...item, id: saved?.id || tempId });
                      addNotification({ title: '已存入知识库', body: `「${title}」已保存到个人知识库`, type: 'success' });
                    } catch (err) {
                      addNotification({ title: '存入知识库失败', body: err instanceof Error ? err.message : '服务端写入失败，请重试', type: 'error' });
                    }
                  }}
                  className="flex items-center gap-1.5 px-3 py-1.5 text-[11px] rounded-lg bg-[var(--pc-item)] text-[var(--pc-text-secondary)] hover:bg-[var(--pc-hover)] transition-colors"
                >
                  <BookOpen className="w-3 h-3" /> 存入知识库
                </button>
                {/* 导出 Word */}
                <button
                  onClick={() => {
                    const html = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40"><head><meta charset="utf-8"><title>政策链分析报告</title></head><body style="font-family:SimSun,serif;font-size:12pt;margin:2cm">${
                      report!.split('\n').map((line) => {
                        if (/^\s*\|[-|:\s]+\|\s*$/.test(line)) return '';
                        if (line.startsWith('# ')) return `<h1>${line.slice(2)}</h1>`;
                        if (line.startsWith('## ')) return `<h2>${line.slice(3)}</h2>`;
                        if (line.startsWith('### ')) return `<h3>${line.slice(4)}</h3>`;
                        if (line.startsWith('|')) return `<p style="font-family:monospace;font-size:10pt">${line}</p>`;
                        if (line.startsWith('- ') || line.startsWith('* ')) return `<li>${line.slice(2)}</li>`;
                        if (line.startsWith('**') && line.endsWith('**')) return `<p><b>${line.slice(2, -2)}</b></p>`;
                        return line.trim() ? `<p style="margin:4px 0">${line}</p>` : '<br/>';
                      }).join('')
                    }</body></html>`;
                    const blob = new Blob(['\ufeff' + html], { type: 'application/msword;charset=utf-8' });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = `政策链传导分析报告_${new Date().toISOString().slice(0, 10)}.doc`;
                    a.click();
                    URL.revokeObjectURL(url);
                  }}
                  className="flex items-center gap-1.5 px-3 py-1.5 text-[11px] rounded-lg bg-[var(--pc-item)] text-[var(--pc-text-secondary)] hover:bg-[var(--pc-hover)] transition-colors"
                >
                  <FileDown className="w-3 h-3" /> 导出 Word
                </button>
                {/* 复制 */}
                <button
                  onClick={() => {
                    navigator.clipboard.writeText(report!)
                      .then(() => addNotification({ title: '已复制', body: '报告内容已复制到剪贴板', type: 'success' }))
                      .catch(() => addNotification({ title: '复制失败', body: '无法访问剪贴板，请手动选择文本复制', type: 'error' }));
                  }}
                  className="flex items-center gap-1.5 px-3 py-1.5 text-[11px] rounded-lg bg-[var(--pc-item)] text-[var(--pc-text-secondary)] hover:bg-[var(--pc-hover)] transition-colors"
                >
                  <Download className="w-3 h-3" /> 复制
                </button>
                <button onClick={() => setShowReport(false)} className="p-1.5 rounded-lg text-[var(--pc-text-subtle)] hover:bg-[var(--pc-hover)]">
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-y-auto p-6">
              {/* 过滤 Markdown 表格分隔行（|---|---|），渲染为正常内容 */}
              <MarkdownContent text={report!.split('\n').filter((l) => !/^\s*\|[-|:\s]+\|\s*$/.test(l)).join('\n')} />
            </div>
          </div>
        </div>
      )}

      {/* ── 追问弹窗 ── */}
      {drilldownGap && (
        <DrilldownModal
          gap={drilldownGap}
          levelNames={result?.levelNames || levelNames}
          params={params}
          onClose={() => setDrilldownGap(null)}
        />
      )}
    </div>
  );
}
