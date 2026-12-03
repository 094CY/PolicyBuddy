import { useMemo, useState } from 'react';
import { useAppStore } from '../stores/appStore';
import { api } from '../utils/api';
import AnalysisReport from '../components/result/AnalysisReport';
import MaterialResultView from '../components/result/MaterialResultView';
import UnifiedComposer from '../components/composer/UnifiedComposer';
import type { ConversationMessage } from '../components/result/ConversationView';
import {
  ArrowLeft, Clock, CheckCircle2, XCircle, Loader2, AlertTriangle,
  Download, Database, RotateCcw,
  GitMerge, ShieldAlert, ClipboardList, Lightbulb,
} from 'lucide-react';
import type { AnalysisResult } from '../types';
import { activeUsableModel } from '../utils/model';

const sceneLabels: Record<string, string> = {
  A: '一致性校验', B: '单文件解析', C: '合规预审', D: '执行清单', E: '决策简报',
  M1: '工作总结', M2: '项目申报', M3: '调研报告', M4: '整改方案', M5: '请示报告', M6: '宣传材料', M7: '材料润色',
  chain: '政策链分析', custom: '自定义分析',
};

function fmtTime(raw: string): string {
  if (!raw) return '';
  const d = new Date(raw.includes('T') ? raw : raw.replace(' ', 'T'));
  if (Number.isNaN(d.getTime())) return raw;
  return d.toLocaleString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}

/**
 * 任务记录详情页（只读）。
 * 与「新建任务」表单彻底隔离：只要 activeTaskId 存在，主区就渲染本页。
 * 结果区按「结论先行 / 分区导航 / 单一分区」组织，不再平铺十几个折叠卡。
 */
export default function TaskDetailPage() {
  const {
    activeTaskId, tasks, homeUIState, setActiveTaskId, setActiveChatSessionId,
    setPage, resetHomeUIState, updateTask,
    addNotification, addLocalKnowledge,
  } = useAppStore();

  const task = useMemo(() => tasks.find((t) => t.id === activeTaskId), [tasks, activeTaskId]);
  const restoring = homeUIState.restoringTaskId === activeTaskId;
  // Hooks 必须在所有提前返回之前调用，否则记录加载态会触发 Hooks 顺序错误
  /* 材料记录底部「继续调整」：真实走流式模型，完成后同时更新最终成稿与撰写过程 */
  const [adjustInput, setAdjustInput] = useState('');
  const [adjusting, setAdjusting] = useState(false);
  const [adjustError, setAdjustError] = useState('');

  const backToNewTask = () => {
    setActiveTaskId(null);
    setActiveChatSessionId(null);
    resetHomeUIState();
    setPage('home');
  };

  const handleRetry = async () => {
    if (!task) return;
    const s = useAppStore.getState();
    const m = activeUsableModel(s.settings);
    try {
      await api.retryTask(task.id, { apiKey: m?.apiKey || '', apiEndpoint: m?.apiEndpoint || '', model: m?.model || '' });
      updateTask(task.id, { status: 'analyzing', progress: 20 });
      addNotification({ title: '已重新排队', body: `「${task.fileName}」正在重新分析`, type: 'success' });
      backToNewTask();
    } catch (e) {
      addNotification({ title: '重新分析失败', body: e instanceof Error ? e.message : String(e), type: 'error' });
    }
  };

  const handleStore = async () => {
    if (!task) return;
    const r = task.result as (AnalysisResult & { errorCode?: string }) | undefined;
    const content = task.taskType === 'material'
      ? (task.content || '')
      : JSON.stringify((r && !r.errorCode ? r : null) || task.chainData || {}, null, 2);
    if (!content || content === '{}') {
      addNotification({ title: '无可存入内容', body: '该任务暂无已保存的结果内容', type: 'error' }); return;
    }
    try {
      const saved = await api.createKnowledge({
        category: task.taskType === 'material' ? '生成材料' : '分析报告',
        title: task.fileName, content: content.slice(0, 10000), source: '任务记录', scope: 'personal',
      }) as { id?: string };
      addLocalKnowledge({ id: saved?.id || `td_${task.id}`, category: '分析报告', title: task.fileName, content: content.slice(0, 10000), source: '任务记录', updatedAt: new Date().toISOString().slice(0, 10), scope: 'personal' });
      addNotification({ title: '已存入知识库', body: `「${task.fileName}」已保存`, type: 'success' });
    } catch (e) {
      addNotification({ title: '存入知识库失败', body: e instanceof Error ? e.message : String(e), type: 'error' });
    }
  };

  if (restoring && !task?.result && !task?.content && !task?.chainData && !task?.messages?.length) {
    return (
      <div className="h-full flex flex-col items-center justify-center gap-3">
        <Loader2 className="w-6 h-6 text-[var(--pc-accent)] animate-spin" />
        <p className="text-[13px] text-[var(--pc-text-subtle)]">正在加载任务记录…</p>
      </div>
    );
  }

  if (!task) {
    return (
      <div className="h-full flex flex-col items-center justify-center gap-3">
        <AlertTriangle className="w-7 h-7 text-[var(--pc-warning)]" />
        <p className="text-[13px] text-[var(--pc-text-primary)]">该任务记录已不存在</p>
        <button onClick={backToNewTask} className="mt-1 px-3 py-1.5 rounded-lg text-[12px] bg-[var(--pc-item)] hover:bg-[var(--pc-hover)]">返回新任务</button>
      </div>
    );
  }

  const type = task.taskType || 'policy';
  const rawResult = task.result as (AnalysisResult & { errorCode?: string }) | undefined;
  const isValidResult = !!rawResult && !rawResult.errorCode
    && !!(rawResult.summary || rawResult.deviations || rawResult.suggestions || rawResult.actionList
      || rawResult.docElements || rawResult.riskLevel || rawResult.parseMode);
  const statusLabel = task.status === 'completed' ? '已完成' : task.status === 'error' ? '失败' : task.status === 'analyzing' ? '分析中' : '待开始';
  const StatusIcon = task.status === 'completed' ? CheckCircle2 : task.status === 'error' ? XCircle : task.status === 'analyzing' ? Loader2 : Clock;
  const statusColor = task.status === 'completed' ? 'var(--pc-success)' : task.status === 'error' ? 'var(--pc-danger)' : task.status === 'analyzing' ? 'var(--pc-info)' : 'var(--pc-text-subtle)';

  const hasPolicyResult = type === 'policy' && isValidResult;
  const hasMaterialContent = type === 'material' && !!(task.content || task.messages?.length);
  const hasChainData = type === 'chain' && !!task.chainData;
  const hasAnyContent = hasPolicyResult || hasMaterialContent || hasChainData;

  const messages: ConversationMessage[] = (task.messages || []).map((m) => ({
    id: m.id, role: m.role, content: m.content, timestamp: m.timestamp,
  }));

  const handleContinueAdjust = async () => {
    const text = adjustInput.trim();
    if (!text || adjusting || !task) return;
    const { settings } = useAppStore.getState();
    const model = activeUsableModel(settings);
    if (!model?.apiEndpoint || !model?.model) {
      setAdjustError('请先在「设置 → AI 模型」中配置可用模型');
      return;
    }
    setAdjusting(true);
    setAdjustError('');
    let accumulated = '';
    const now = new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
    try {
      await api.generateMaterialStream(
        {
          prompt: text,
          templateType: task.scene,
          apiKey: model.apiKey || '',
          apiEndpoint: model.apiEndpoint,
          model: model.model,
          // 当前成稿作为参考原文，新需求作为本轮指令，历史消息作为上下文
          referenceFileContent: task.content || '',
          conversationHistory: messages.map((m) => ({ role: m.role, content: m.content })),
        },
        (chunk) => { accumulated += chunk; }
      );
      if (!accumulated.trim()) throw new Error('模型未返回内容，请重试');
      const allMessages: ConversationMessage[] = [
        ...messages,
        { id: `u_${Date.now()}`, role: 'user', content: text, timestamp: now },
        { id: `a_${Date.now()}`, role: 'assistant', content: accumulated, timestamp: now },
      ];
      const newContent = accumulated;
      // 落库结构要求 timestamp 必填，展示结构允许省略
      const persistedMessages = allMessages.map((m) => ({
        id: m.id, role: m.role, content: m.content, timestamp: m.timestamp || '',
      }));
      updateTask(task.id, { content: newContent, messages: persistedMessages });
      await api.archiveTask({
        id: task.id, taskType: 'material', fileName: task.fileName, scene: task.scene,
        status: 'completed', progress: 100, createdBy: task.createdBy || '',
        content: newContent, messages: persistedMessages, createdAt: task.createdAt,
      });
      setAdjustInput('');
      addNotification({ title: '材料已调整', body: '最终成稿与撰写过程已更新', type: 'success' });
    } catch (e) {
      setAdjustError(e instanceof Error ? e.message : String(e));
    } finally {
      setAdjusting(false);
    }
  };

  return (
    <div className="h-full flex flex-col min-h-0">
      {/* 头部：统一框架第一层；标题 + 淡元信息 + 操作，不画横线 */}
      <div className="shrink-0 bg-[var(--pc-bg)] px-6 pt-4 pb-3">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <button onClick={backToNewTask} title="返回" aria-label="返回"
              className="shrink-0 p-1.5 rounded-lg text-[var(--pc-text-subtle)] hover:text-[var(--pc-text-primary)] hover:bg-[var(--pc-hover)] transition-colors">
              <ArrowLeft className="w-4 h-4" />
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-2 min-w-0">
                <h1 className="text-[14px] font-semibold text-[var(--pc-text-primary)] truncate max-w-[420px]" title={task.fileName}>{task.fileName}</h1>
                <span className="shrink-0 inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-[var(--pc-item)]" style={{ color: statusColor }}>
                  <StatusIcon className={`w-3 h-3 ${task.status === 'analyzing' ? 'animate-spin' : ''}`} />{statusLabel}
                </span>
              </div>
              <div className="mt-1 flex items-center gap-2 text-[11px] text-[var(--pc-text-subtle)] flex-wrap">
                <span>{sceneLabels[task.scene] || task.scene || '分析任务'}</span>
                <span>·</span><span>{type === 'chain' ? '政策链' : type === 'material' ? '材料撰写' : '政策校准'}</span>
                <span>·</span><span>{fmtTime(task.createdAt)}</span>
                {task.createdBy && <><span>·</span><span>{task.createdBy}</span></>}
                <span>·</span><span>AI 生成内容，请核实重要信息</span>
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {task.status === 'error' && (
              <button onClick={() => void handleRetry()}
                className="flex items-center gap-1 px-2.5 py-1.5 rounded-md text-[11.5px] font-medium bg-[var(--pc-accent-soft)] text-[var(--pc-text-primary)] hover:opacity-80 transition-opacity">
                <RotateCcw className="w-3.5 h-3.5" />重新分析
              </button>
            )}
            {/* 阅读态只保留两个结果处置动作；导出/沉淀之外的记录级操作统一在侧栏时间线行内 */}
            {hasAnyContent && (
              <>
                {type === 'policy' && (
                  <button onClick={() => void api.downloadReport(task.id, `${task.fileName || '分析报告'}.html`).catch((e) => useAppStore.getState().addNotification({ title: '导出失败', body: e instanceof Error ? e.message : '未知错误', type: 'error' }))}
                    className="flex items-center gap-1 px-2 py-1.5 rounded-lg text-[11.5px] text-[var(--pc-text-subtle)] hover:text-[var(--pc-text-primary)] hover:bg-[var(--pc-hover)] transition-colors">
                    <Download className="w-3.5 h-3.5" />导出报告
                  </button>
                )}
                {hasMaterialContent && !!task.content && (
                  <button onClick={() => void api.exportWord(task.fileName, task.content || '')}
                    className="flex items-center gap-1 px-2 py-1.5 rounded-lg text-[11.5px] text-[var(--pc-text-subtle)] hover:text-[var(--pc-text-primary)] hover:bg-[var(--pc-hover)] transition-colors">
                    <Download className="w-3.5 h-3.5" />导出 Word
                  </button>
                )}
                <button onClick={() => void handleStore()}
                  className="flex items-center gap-1 px-2 py-1.5 rounded-lg text-[11.5px] text-[var(--pc-text-subtle)] hover:text-[var(--pc-text-primary)] hover:bg-[var(--pc-hover)] transition-colors">
                  <Database className="w-3.5 h-3.5" />存入知识库
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      {/* 结果主体：三种记录共用同一框架（统一内容宽度 + 按类型分发内容组件） */}
      <div className="flex-1 overflow-auto min-h-0 px-6 py-5">
        {hasPolicyResult ? (
          <div className="max-w-[980px] mx-auto w-full">
            <AnalysisReport result={rawResult as AnalysisResult} fileName={task.fileName} />
          </div>
        ) : hasMaterialContent ? (
          <MaterialResultView messages={messages} content={task.content || ''} fileName={task.fileName} />
        ) : hasChainData ? (
          <ChainSummary data={task.chainData as Record<string, unknown>} />
        ) : (
          <div className="max-w-[620px] mx-auto pc-card pc-shadow rounded-xl px-6 py-10 flex flex-col items-center gap-3 text-center">
            {task.status === 'error' ? <XCircle className="w-8 h-8 text-[var(--pc-danger)]" /> : <AlertTriangle className="w-8 h-8 text-[var(--pc-warning)]" />}
            <h3 className="text-[13.5px] font-medium text-[var(--pc-text-primary)]">
              {task.status === 'error' ? '该任务执行失败，未产生结果' : '该任务记录未保存结果内容'}
            </h3>
            <p className="text-[12px] text-[var(--pc-text-subtle)] leading-relaxed">
              {task.error || '服务端仅保留了任务元信息，没有可展示的分析结果或生成材料。不会用示例内容代替真实结果。'}
            </p>
            {task.status === 'error' && (
              <button onClick={() => void handleRetry()} className="mt-1 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] bg-[var(--pc-item)] hover:bg-[var(--pc-hover)] text-[var(--pc-text-primary)]">
                <RotateCcw className="w-3.5 h-3.5" />重新分析
              </button>
            )}
          </div>
        )}
      </div>

      {/* 统一框架第三层：迭代型结果（材料）底部继续调整；结论型结果不伪造输入框 */}
      {hasMaterialContent && (
        <div className="shrink-0 px-6 pb-4 pt-2">
          <div className="max-w-[980px] mx-auto w-full">
            <UnifiedComposer
              mode="adjust"
              compact
              value={adjustInput}
              onChange={setAdjustInput}
              onSend={() => void handleContinueAdjust()}
              loading={adjusting}
              canSend={!!adjustInput.trim()}
              sendLabel="发送"
              kbItems={[]}
              onKbItemsChange={() => {}}
              skillId={null}
              onSkillChange={() => {}}
              onUpload={() => {}}
              enterToSend
            />
            {adjustError && <p className="mt-1.5 text-[11px] text-[var(--pc-danger)]">调整失败：{adjustError}</p>}
            {adjusting && !adjustError && <p className="mt-1.5 text-[11px] text-[var(--pc-text-subtle)]">正在按你的要求重新生成成稿，完成后会更新成稿与生成过程…</p>}
          </div>
        </div>
      )}
    </div>
  );
}

/* 政策链：同样按「结论带 + 分区」组织，不再三段卡片平铺 */
function ChainSummary({ data }: { data: Record<string, unknown> }) {
  const summary = typeof data.chainSummary === 'string' ? data.chainSummary : '';
  const risk = typeof data.riskLevel === 'string' ? data.riskLevel : '';
  const gaps = Array.isArray(data.transmissionGaps) ? data.transmissionGaps as Array<Record<string, unknown>> : [];
  const suggestions = Array.isArray(data.suggestions) ? data.suggestions as Array<Record<string, unknown>> : [];
  const aligned = Array.isArray(data.alignedPoints) ? data.alignedPoints as string[] : [];
  const actions = Array.isArray(data.actionList) ? data.actionList as Array<Record<string, unknown>> : [];
  const sections = [
    gaps.length > 0 && { key: 'gaps', label: '传导偏差', icon: ShieldAlert, count: gaps.length },
    suggestions.length > 0 && { key: 'sug', label: '整改建议', icon: Lightbulb, count: suggestions.length },
    actions.length > 0 && { key: 'act', label: '行动计划', icon: ClipboardList, count: actions.length },
    aligned.length > 0 && { key: 'aligned', label: '一致项', icon: CheckCircle2, count: aligned.length },
  ].filter(Boolean) as { key: string; label: string; icon: React.ElementType; count: number }[];
  const [active, setActive] = useState(sections[0]?.key || '');

  return (
    <div className="max-w-[980px] mx-auto w-full">
      <div className="rounded-2xl border border-[var(--pc-border)] bg-[var(--pc-card)] pc-shadow overflow-hidden">
        <div className="px-6 py-5" style={{ borderLeft: '4px solid var(--pc-warning)' }}>
          <div className="flex items-center gap-2.5">
            <GitMerge className="w-5 h-5 text-[var(--pc-warning)]" />
            <span className="text-[15px] font-semibold text-[var(--pc-text-primary)]">政策链传导分析</span>
            {risk && <span className="text-[11px] px-2 py-0.5 rounded-full bg-[var(--pc-warning-soft)] text-[var(--pc-warning)]">风险 {risk}</span>}
          </div>
          <p className="mt-2 text-[13.5px] leading-[1.75] text-[var(--pc-text-primary)]">{summary || '未保存传导摘要文本'}</p>
          <div className="mt-4 pt-3.5 border-t border-[var(--pc-border)] flex items-center gap-6 text-[12px] text-[var(--pc-text-subtle)]">
            <span>偏差 <span className="font-semibold text-[var(--pc-text-primary)]">{gaps.length}</span></span>
            <span>一致项 <span className="font-semibold text-[var(--pc-text-primary)]">{aligned.length}</span></span>
            <span>行动 <span className="font-semibold text-[var(--pc-text-primary)]">{actions.length}</span></span>
          </div>
        </div>
      </div>
      {sections.length > 0 && (
        <>
          <div className="mt-5 flex items-center gap-1.5 flex-wrap" role="tablist">
            {sections.map((s) => {
              const Icon = s.icon;
              return (
                <button key={s.key} role="tab" aria-selected={active === s.key} onClick={() => setActive(s.key)}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12.5px] transition-colors ${active === s.key ? 'bg-[var(--pc-accent-soft)] text-[var(--pc-text-primary)] font-medium' : 'text-[var(--pc-text-muted)] hover:bg-[var(--pc-item)]'}`}>
                  <Icon className="w-3.5 h-3.5" />{s.label}<span className="text-[10.5px] opacity-70">{s.count}</span>
                </button>
              );
            })}
          </div>
          <div className="mt-4 space-y-2" role="tabpanel">
            {active === 'gaps' && gaps.map((g, i) => (
              <div key={i} className="px-4 py-3 rounded-xl border border-[var(--pc-border)] bg-[var(--pc-card)]">
                <div className="text-[11px] text-[var(--pc-text-subtle)]">{String(g.fromLevel || '')} → {String(g.toLevel || '')}</div>
                <p className="mt-1 text-[12.5px] leading-relaxed text-[var(--pc-text-primary)]">{String(g.description || '')}</p>
                {Boolean(g.policyBasis) && <p className="mt-1.5 text-[11.5px] text-[var(--pc-text-muted)]">依据：{String(g.policyBasis)}</p>}
              </div>
            ))}
            {active === 'sug' && suggestions.map((s, i) => (
              <div key={i} className="px-4 py-3 rounded-xl border border-[var(--pc-border)] bg-[var(--pc-card)] text-[12.5px] leading-relaxed text-[var(--pc-text-primary)]">
                {i + 1}. {String(s.content || '')}
              </div>
            ))}
            {active === 'act' && actions.map((a, i) => (
              <div key={i} className="px-4 py-3 rounded-xl border border-[var(--pc-border)] bg-[var(--pc-card)]">
                <p className="text-[12.5px] text-[var(--pc-text-primary)]">{String(a.content || '')}</p>
                <div className="mt-1 text-[11px] text-[var(--pc-text-subtle)]">责任：{String(a.responsible || '未指定')} · 截止：{String(a.deadline || '未设')}</div>
              </div>
            ))}
            {active === 'aligned' && aligned.map((t, i) => (
              <div key={i} className="px-4 py-3 rounded-xl border border-[var(--pc-border)] bg-[var(--pc-card)] text-[12.5px] text-[var(--pc-text-primary)]">
                <CheckCircle2 className="w-3.5 h-3.5 inline mr-2 text-[var(--pc-success)]" />{String(t)}
              </div>
            ))}
          </div>
        </>
      )}
      {sections.length === 0 && <p className="mt-5 text-center text-[12px] text-[var(--pc-text-subtle)]">该政策链结果未保存结构化明细。</p>}
    </div>
  );
}
