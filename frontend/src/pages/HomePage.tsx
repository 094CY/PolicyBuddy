import { useState, useRef, useEffect, useCallback } from 'react';
import { useAppStore } from '../stores/appStore';
import { useAnalysis } from '../hooks/useAnalysis';
import AnalysisReport from '../components/result/AnalysisReport';
import WorkbenchModeSwitch from '../components/layout/WorkbenchModeSwitch';
import UnifiedComposer from '../components/composer/UnifiedComposer';
import MarkdownContent from '../components/MarkdownContent';
import { api } from '../utils/api';
import { isModelReady, activeUsableModel } from '../utils/model';
import type { AnalysisResult } from '../types/index';


import {
  FileText,
  Upload,
  X,
  AlertTriangle,
  Download,
  RotateCcw,
  CheckCircle2,
  Sparkles,
  FileSearch,
  Paperclip,
  Bot,
  BookOpen,
  Target,
  ClipboardList,
  Newspaper,
  LayoutTemplate,
  Search,
  FileDown,
  Database,
  Wand2,
  Loader2,
} from 'lucide-react';

/* ── 政策校准场景（UI 配置，skillId 从 skills_scenes 关联表动态加载）── */
const policyScenes = [
  {
    id: 'A', label: '一致性校验', desc: '上级政策与下级文件逐条比对',
    icon: Target, needsBaseline: true, needsTarget: true,
    baselineLabel: '上级政策文件', targetLabel: '下级执行文件',
  },
  {
    id: 'B', label: '单文件解析', desc: '解析政策文件，输出结构化要素表',
    icon: FileSearch, needsBaseline: false, needsTarget: true,
    baselineLabel: '', targetLabel: '上传政策文件',
  },
  {
    id: 'C', label: '合规预审', desc: '项目文件对照政策全面检测',
    icon: Search, needsBaseline: true, needsTarget: true,
    baselineLabel: '政策依据文件', targetLabel: '项目/工作文件',
  },
  {
    id: 'D', label: '执行清单', desc: '生成基层执行明白纸',
    icon: ClipboardList, needsBaseline: true, needsTarget: false,
    baselineLabel: '政策文件', targetLabel: '',
  },
  {
    id: 'E', label: '决策简报', desc: '压缩为一页纸决策参考',
    icon: Newspaper, needsBaseline: true, needsTarget: false,
    baselineLabel: '政策文件', targetLabel: '',
  },
];

const materialTemplates = [
  { id: 'M1', label: '工作总结', desc: '年度/季度工作总结报告', icon: LayoutTemplate },
  { id: 'M2', label: '项目申报', desc: '农业项目资金申报材料', icon: FileText },
  { id: 'M3', label: '调研报告', desc: '实地调研情况分析报告', icon: Search },
  { id: 'M4', label: '整改方案', desc: '审计/检查整改方案', icon: ClipboardList },
  { id: 'M5', label: '请示报告', desc: '向上级请示/汇报材料', icon: Newspaper },
  { id: 'M6', label: '宣传材料', desc: '政策解读/宣传稿', icon: BookOpen },
  { id: 'M7', label: '材料润色', desc: '对现有材料进行规范化润色优化', icon: Wand2 },
];

/* ── 消息类型 ─────────────────────────────────── */
interface ChatMsg {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
  streaming?: boolean;
}

export default function HomePage() {
  const { settings, policyDocs, localKnowledges, workDatas, homeUIState, setHomeUIState, addTask, currentUser, activeTaskId } = useAppStore();
  const { analyze, loading, error, result, progress, reset } = useAnalysis();

  /* 场景是产品能力入口，始终全部可见（含 M7 材料润色）。
     技能绑定只用于增强提示词，不因为技能停用/缺绑定就让整个能力入口消失。
     修复前 visibleTemplates 依赖 material_M* 绑定，M7 无绑定导致默认不可见。 */
  const visibleScenes = policyScenes;
  const visibleTemplates = materialTemplates;

  /* 当前激活的任务模块 —— 从 store 恢复 */
  const [activeModule, setActiveModule] = useState<'policy' | 'material'>(homeUIState.activeModule === 'material' ? 'material' : 'policy');
  const [selectedScene, setSelectedScene] = useState<string>(homeUIState.selectedScene ?? 'A');

  /* 技能变化时自动修正选中场景 */
  useEffect(() => {
    const list = activeModule === 'policy' ? visibleScenes : visibleTemplates;
    if (list.length > 0 && !list.find((s) => s.id === selectedScene)) {
      setSelectedScene(list[0].id);
    }
  }, [visibleScenes, visibleTemplates, activeModule, selectedScene]);

  /* 文件 */
  const [baselineFile, setBaselineFile] = useState<File | null>(null);
  const [targetFile, setTargetFile] = useState<File | null>(null);

  /* 结果展示 —— 从 store 恢复 */
  const [showResult, setShowResult] = useState(homeUIState.showResult ?? false);
  // 恢复任务记录时，result 来自 store（useAnalysis 在重挂载时永远是 null）
  const [restoredResult, setRestoredResult] = useState<AnalysisResult | null>(homeUIState.result ?? null);

  /* 输入区 —— 从 store 恢复 */
  const [chatInput, setChatInput] = useState('');
  const [refineInput, setRefineInput] = useState('');  // 生成后追问/修改输入框
  const [, setInputCollapsed] = useState(false);  // 生成后折叠输入区
  const [chatMessages, setChatMessages] = useState<ChatMsg[]>(homeUIState.chatMessages ?? []);
  const [materialLoading, setMaterialLoading] = useState(false);
  const [materialError, setMaterialError] = useState<string | null>(null);
  const [lastGeneratedContent, setLastGeneratedContent] = useState<string>(homeUIState.lastGeneratedContent ?? '');

  /* ── 外部恢复/重置 homeUIState 时同步到本地状态（单向：store → 组件） ── */
  useEffect(() => {
    setActiveModule(homeUIState.activeModule === 'material' ? 'material' : 'policy');
    setSelectedScene(homeUIState.selectedScene ?? 'A');
    setShowResult(homeUIState.showResult ?? false);
    setRestoredResult(homeUIState.result ?? null);
    setChatMessages(homeUIState.chatMessages ?? []);
    setLastGeneratedContent(homeUIState.lastGeneratedContent ?? '');
    // showResult 为 false 说明回到了新建/配置态：同步清理输入区折叠与已选文件
    if (!homeUIState.showResult) {
      setInputCollapsed(false);
      setBaselineFile(null);
      setTargetFile(null);
    }
  }, [
    homeUIState.activeModule,
    homeUIState.selectedScene,
    homeUIState.showResult,
    homeUIState.result,
    homeUIState.chatMessages,
    homeUIState.lastGeneratedContent,
  ]);

  /* 知识库引用 */
  const [selectedKbItems, setSelectedKbItems] = useState<Array<{ id: string; type: 'policy' | 'local' | 'workdata'; title: string }>>([]);

  /* 辅助 Skill 选择（追加额外 system prompt，不替换内置校准逻辑） */
  const [selectedAuxSkillId, setSelectedAuxSkillId] = useState<string | null>(null);


  /* refs */
  const baselineInputRef = useRef<HTMLInputElement | null>(null);
  const targetInputRef = useRef<HTMLInputElement | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  const currentSceneList = activeModule === 'policy' ? visibleScenes : visibleTemplates;
  const currentScene = currentSceneList.find((s) => s.id === selectedScene);

  const activeModel = activeUsableModel(settings);
  const hasApiKey = isModelReady(activeModel);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [chatMessages]);

  /* result 变化时同步到 store */
  useEffect(() => {
    if (result) {
      setHomeUIState({ result });
    }
  }, [result]);

  /* ── 分析任务 ──────────────────────────────── */
  const canAnalyze = () => {
    if (loading) return false;
    if (activeModule !== 'policy') return false;
    if (!currentScene) return false;               // 场景被技能配置隐藏时不静默放行
    if (!hasApiKey) return false;                  // 未配置可用模型不允许发起（避免必然失败）
    const s = currentScene as any;
    if (s?.needsBaseline && !baselineFile) return false;
    if (s?.needsTarget && !targetFile) return false;
    return true;
  };

  const handleAnalyze = async () => {
    if (activeModule !== 'policy') return;
    const s = currentScene as any;
    // 主分析文件：有 needsTarget 用 targetFile，否则用 baselineFile（场景D/E）
    const primaryFile = s?.needsTarget ? targetFile : baselineFile;
    if (!primaryFile) return;
    try {
      let baselineTaskId: string | undefined;
      if (s?.needsBaseline && baselineFile && s?.needsTarget) {
        const baseRes = await api.uploadFile(baselineFile, `${selectedScene}_baseline`);
        baselineTaskId = baseRes.taskId;
      }

      const extraPrompt = chatInput;

      await analyze(primaryFile, selectedScene, {
        kbRefs: selectedKbItems,
        baselineTaskId,
        auxSkillId: selectedAuxSkillId || undefined,
        extraPrompt: extraPrompt || undefined,
      });
      setShowResult(true);
    } catch (err) {
      useAppStore.getState().addNotification({ title: '分析发起失败', body: err instanceof Error ? err.message : '未知错误', type: 'error' });
    }
  };

  const handleReset = () => {
    setBaselineFile(null);
    setTargetFile(null);
    setShowResult(false);
    setInputCollapsed(false);
    setChatMessages([]);
    setLastGeneratedContent('');
    setRefineInput('');
    reset();
    // 退出历史查看态：清除激活任务标记，回到纯新建态
    const { setActiveTaskId } = useAppStore.getState();
    setActiveTaskId(null);
    setHomeUIState({ showResult: false, result: null, lastGeneratedContent: '', chatMessages: [], viewingTask: null, restoringTaskId: null });
  };

  const handleExport = () => {
    if (!displayResult) return;
    let text: string;
    if (displayResult.parseMode === 'single' && displayResult.docElements) {
      // 场景B：导出要素表
      const el = displayResult.docElements;
      const lines = [
        `# 政策文件要素解析报告`,
        `解析时间：${new Date().toLocaleString('zh-CN')}`,
        ``,
        `## 文件基本信息`,
        el.title ? `标题：${el.title}` : '',
        el.docNumber ? `发文字号：${el.docNumber}` : '',
        el.issuer ? `发文机关：${el.issuer}` : '',
        el.date ? `成文日期：${el.date}` : '',
        el.recipient ? `主送机关：${el.recipient}` : '',
        el.policyType ? `文件类型：${el.policyType}` : '',
        el.policyLevel ? `政策层级：${el.policyLevel}` : '',
        el.domain ? `政策领域：${el.domain}` : '',
        el.targetObject ? `政策对象：${el.targetObject}` : '',
        ``,
        `## 核心目标`,
        ...(el.coreObjectives || []).map((o, i) => `${i + 1}. ${o}`),
        ``,
        `## 关键要求`,
        ...(el.keyRequirements || []).map((r, i) => `${i + 1}. ${r}`),
        ``,
        el.fundInfo?.hasFund ? [
          `## 资金信息`,
          el.fundInfo.totalAmount ? `总额：${el.fundInfo.totalAmount}` : '',
          el.fundInfo.fundSource ? `来源：${el.fundInfo.fundSource}` : '',
          ...(el.fundInfo.fundUsage || []).map((u, i) => `用途${i + 1}：${u}`),
        ].filter(Boolean).join('\n') : '',
        ``,
        (el.timeline || []).length > 0 ? [
          `## 时间节点`,
          ...(el.timeline || []).map((t) => `${t.event}：${t.deadline}`),
        ].join('\n') : '',
        ``,
        el.summary ? `## 精要概述\n${el.summary}` : '',
        displayResult.parseNotes ? `\n## 解析备注\n${displayResult.parseNotes}` : '',
      ].filter((l) => l !== null && l !== undefined).join('\n');
      text = lines;
    } else {
      // 场景A/C/D/E：导出合规分析
      text = [
        `# 政策校准分析报告`,
        `场景：${currentScene?.label}`,
        `时间：${new Date().toLocaleString('zh-CN')}`,
        `风险等级：${displayResult.riskLevel}  风险评分：${displayResult.riskScore}/100`,
        `摘要：${displayResult.summary}`,
        `偏差清单：`,
        ...(displayResult.deviations || []).map((d: any, i: number) => `${i + 1}. [${d.severity}] ${d.type} - ${d.description}`),
        `建议措施：`,
        ...(displayResult.suggestions || []).map((s: any, i: number) => `${i + 1}. ${s.category}：${s.content}`),
      ].join('\n');
    }
    // 真 TXT：按钮写 TXT 就产出 .txt 纯文本，不再用 HTML 伪装 .doc；
    // 同时消除把未转义内容拼进 HTML 的 XSS 风险。
    const blob = new Blob(['\ufeff' + text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `分析报告_${new Date().toISOString().slice(0, 10)}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  /* ── 材料流式生成 ─────────────────────────── */
  const handleGenerateMaterial = useCallback(async (overrideText?: string) => {
    if (materialLoading) return;
    let userText = (overrideText ?? chatInput).trim() || `请生成${currentScene?.label}`;

    const userMsg: ChatMsg = {
      id: `u_${Date.now()}`,
      role: 'user',
      content: userText,
      timestamp: new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }),
    };

    // 对话历史只包含本次用户消息之前已完成的轮次，供追问基于上轮内容修改
    const existingMsgs = chatMessages.filter((m) => !m.streaming);
    const conversationHistory = existingMsgs.map((m) => ({
      role: m.role,
      content: m.content,
    }));

    setChatMessages((prev) => [...prev, userMsg]);
    setChatInput('');
    setMaterialError(null);

    const aiMsgId = `a_${Date.now()}`;
    setChatMessages((prev) => [
      ...prev,
      { id: aiMsgId, role: 'assistant', content: '', timestamp: new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }), streaming: true },
    ]);
    setMaterialLoading(true);

    try {
      // 附件统一走后端解析（PDF / Word / TXT / MD），解析失败即中止，不把失败提示当正文
      let referenceFileContent: string | undefined;
      if (targetFile && conversationHistory.length === 0) {
        const uploaded = await api.uploadFile(targetFile, 'material');
        if (!uploaded.filePath) throw new Error(`附件「${targetFile.name}」上传失败：服务端未返回文件路径`);
        const parsed = await api.parseKnowledgeFile(uploaded.filePath);
        const content = parsed.content?.trim();
        if (!content) throw new Error(`附件「${targetFile.name}」未解析出有效文本，请改用 PDF / Word / TXT 文件`);
        referenceFileContent = content.slice(0, 8000);
      }

      let accumulated = '';
      await api.generateMaterialStream(
        {
          prompt: userText,
          templateType: currentScene?.id,
          apiKey: activeModel?.apiKey || '',
          apiEndpoint: activeModel?.apiEndpoint || '',
          model: activeModel?.model || '',
          referenceFileContent,
          conversationHistory,
          auxSkillId: selectedAuxSkillId || undefined,
          // 知识库数据完整传递给后端
          kbRefs: selectedKbItems,
          policyDocs,
          localKnowledges,
          workDatas,
        },
        (chunk) => {
          accumulated += chunk;
          setChatMessages((prev) =>
            prev.map((m) => m.id === aiMsgId ? { ...m, content: accumulated } : m)
          );
        }
      );
      // 空流不是成功：不落任务、不弹成功、保留输入便于重试
      if (!accumulated.trim()) throw new Error('模型未返回内容，请更换模型或调整描述后重试');
      setLastGeneratedContent(accumulated);
      setChatMessages((prev) =>
        prev.map((m) => m.id === aiMsgId ? { ...m, streaming: false } : m)
      );
      // 生成完成后自动折叠输入区，让内容区成为视觉主体
      setInputCollapsed(true);
      // 保存为任务记录：首轮新建，追问更新同一条记录（不再每轮生成一条新任务）
      // 完整对话保留（含历史轮次），任务记录里可回看整段撰写过程
      const allMessages = [
        ...conversationHistory.map((m, i) => ({ id: `h_${i}`, role: m.role as 'user' | 'assistant', content: m.content, timestamp: '' })),
        { id: userMsg.id, role: 'user' as const, content: userMsg.content, timestamp: userMsg.timestamp },
        { id: aiMsgId, role: 'assistant' as const, content: accumulated, timestamp: new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }) },
      ];
      const isFollowUp = conversationHistory.length > 0;
      const existingTaskId = isFollowUp ? useAppStore.getState().tasks.find((t) => t.taskType === 'material' && t.scene === selectedScene)?.id : undefined;
      const taskId = isFollowUp && existingTaskId ? existingTaskId : `mat_${Date.now()}`;
      const newMaterialTask = {
        id: taskId,
        taskType: 'material' as const,
        fileName: `${currentScene?.label || '材料'}：${(conversationHistory[0]?.content || userMsg.content).slice(0, 30)}`,
        scene: currentScene?.id || 'M1',
        status: 'completed' as const,
        progress: 100,
        content: accumulated,
        messages: allMessages,
        createdAt: new Date().toISOString(),
        createdBy: currentUser?.name || '',
      };
      if (isFollowUp && existingTaskId) {
        useAppStore.getState().updateTask(existingTaskId, { content: accumulated, messages: allMessages });
      } else {
        addTask(newMaterialTask);
      }
      useAppStore.getState().archiveTaskToBackend(newMaterialTask);
      // 写回 store，避免切页后材料对话态丢失
      setHomeUIState({ lastGeneratedContent: accumulated, chatMessages: allMessages });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '生成失败';
      setMaterialError(msg);
      setChatMessages((prev) =>
        prev.map((m) => m.id === aiMsgId ? { ...m, content: `生成失败：${msg}`, streaming: false } : m)
      );
    } finally {
      setMaterialLoading(false);
    }
  }, [
    materialLoading, chatInput, chatMessages, currentScene, activeModel, targetFile,
    selectedScene, selectedAuxSkillId, selectedKbItems,
    policyDocs, localKnowledges, workDatas,
    currentUser, addTask, setHomeUIState,
  ]);

  /* ── 聊天/任务发送 ─────────────────────────── */
  const handleSend = () => {
    if (activeModule === 'policy') {
      if (!canAnalyze()) return;
      handleAnalyze();
      return;
    }
    // material 模式：走流式 LLM；上传材料与需求描述二选一即可发起
    if (!chatInput.trim() && !targetFile) return;
    if (!hasApiKey) {
      setMaterialError('未配置可用模型：请在「设置 → AI 模型」中配置并启用模型（本地模型需先探测并填入真实模型 ID）');
      return;
    }
    handleGenerateMaterial();
  };

  /* ── 导出 Word ───────────────────────────────── */
  const handleExportWord = async (content: string, title?: string) => {
    try {
      await api.exportWord(title || `${currentScene?.label || '分析报告'}`, content);
    } catch (err) {
      alert(`导出失败：${err instanceof Error ? err.message : err}`);
    }
  };

  /* ── 文件标签渲染 ───────────────────────────── */
  const renderFileTag = (file: File | null, onClear: () => void) => {
    if (!file) return null;
    return (
      <div className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md bg-[var(--pc-item)] border border-[var(--pc-border)] text-[12px] text-[var(--pc-text-primary)]">
        <FileText className="w-3 h-3 text-[var(--pc-accent)]" />
        <span className="max-w-[140px] truncate">{file.name}</span>
        <span className="text-[10px] text-[var(--pc-text-subtle)]">{(file.size / 1024).toFixed(0)}KB</span>
        <button onClick={onClear} className="p-0.5 rounded hover:bg-[var(--pc-hover)] text-[var(--pc-text-subtle)] hover:text-red-500 transition-colors">
          <X className="w-3 h-3" />
        </button>
      </div>
    );
  };

  /* ═══════════════════════════════════════════════
     结果页
     ═══════════════════════════════════════════════ */
  // 优先取 useAnalysis 的实时结果，没有则用从 store 恢复的历史结果
  const displayResult = result ?? restoredResult;
  // 任务记录查看中（侧栏点开且已锁定 activeTaskId）
  const viewingTask = activeTaskId ? homeUIState.viewingTask : null;
  // 后端拉取历史详情时的加载态
  const restoring = !!homeUIState.restoringTaskId;

  if (restoring && !displayResult) {
    // 历史记录点击后异步拉取详情：显示加载态，避免闪现空白新建表单
    return (
      <div className="h-full flex flex-col items-center justify-center gap-3">
        <Loader2 className="w-6 h-6 text-[var(--pc-accent)] animate-spin" />
        <p className="text-[13px] text-[var(--pc-text-subtle)]">正在加载任务记录…</p>
      </div>
    );
  }

  if (showResult && displayResult) {
    const isParseMode = displayResult.parseMode === 'single' || !!displayResult.docElements;
    // 场景标签映射（任务记录 scene 可能是 A-E 之外的 custom 等）
    const sceneLabel = currentScene?.label
      || (viewingTask?.scene === 'custom' ? '自定义分析'
        : ['A', 'B', 'C', 'D', 'E'].includes(viewingTask?.scene || '')
          ? policyScenes.find((s) => s.id === viewingTask?.scene)?.label
          : viewingTask?.scene || '分析');
    // 任务标题：历史查看显示文件名，实时分析显示场景名
    const taskTitle = viewingTask?.fileName || currentScene?.label || '分析任务';
    return (
      <div className="h-full overflow-auto">
        {/* 顶部：简洁标题行，不用横线分割、不把「新任务」塞进任务头 */}
        <div className="sticky top-0 z-10 bg-[var(--pc-bg)]/95 px-6 pt-4 pb-2 mb-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <button onClick={handleReset} title="返回新任务" aria-label="返回新任务"
                className="shrink-0 p-1.5 rounded-lg text-[var(--pc-text-subtle)] hover:text-[var(--pc-text-primary)] hover:bg-[var(--pc-hover)] transition-colors">
                <RotateCcw className="w-4 h-4" />
              </button>
              <div className="min-w-0">
                <div className="flex items-center gap-2 min-w-0">
                  <h1 className="text-[14px] font-semibold text-[var(--pc-text-primary)] truncate max-w-[420px]" title={taskTitle}>{taskTitle}</h1>
                  <span className="shrink-0 text-[11px] text-[var(--pc-text-subtle)]">{isParseMode ? '解析结果' : '分析结果'}</span>
                </div>
                {viewingTask && (
                  <div className="mt-1 text-[11px] text-[var(--pc-text-subtle)] truncate">
                    {sceneLabel}
                    {viewingTask.createdAt ? ` · ${new Date(viewingTask.createdAt.replace(' ', 'T')).toLocaleString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })}` : ''}
                  </div>
                )}
              </div>
            </div>
            {/* 操作按钮 */}
            <div className="flex items-center gap-1.5">
              <button
                onClick={handleExport}
                className="flex items-center gap-1 px-2.5 py-1.5 rounded-md text-[11px] text-[var(--pc-text-subtle)] hover:text-[var(--pc-text-primary)] hover:bg-[var(--pc-hover)] border border-[var(--pc-border)] transition-colors"
              >
                <Download className="w-3 h-3" /> TXT
              </button>
              <button
                onClick={() => {
                  const lines = isParseMode
                    ? [
                        `# 政策文件解析报告`,
                        `**场景：**${currentScene?.label}`,
                        `**时间：**${new Date().toLocaleString('zh-CN')}`,
                        `## 文件标题\n${displayResult.docElements?.title || ''}`,
                        `## 发文机关\n${displayResult.docElements?.issuer || ''}`,
                        `## 发文字号\n${displayResult.docElements?.docNumber || ''}`,
                        `## 核心目标\n${(displayResult.docElements?.coreObjectives || []).join('\n')}`,
                        `## 关键要求\n${(displayResult.docElements?.keyRequirements || []).join('\n')}`,
                        `## 摘要\n${displayResult.docElements?.summary || displayResult.summary || ''}`,
                        displayResult.parseNotes ? `## 解析备注\n${displayResult.parseNotes}` : '',
                      ]
                    : [
                        `# 政策校准分析报告`,
                        `**场景：**${currentScene?.label}`,
                        `**时间：**${new Date().toLocaleString('zh-CN')}`,
                        `**风险等级：**${displayResult.riskLevel || '-'}  **风险评分：**${displayResult.riskScore ?? '-'}/100`,
                        `## 摘要\n${displayResult.summary || ''}`,
                        `## 偏差清单\n${(displayResult.deviations || []).map((d: any, i: number) => `${i + 1}. **[${d.severity}]** ${d.type}\n   ${d.description}`).join('\n')}`,
                        `## 建议措施\n${(displayResult.suggestions || []).map((s: any, i: number) => `${i + 1}. **${s.category}**：${s.content}`).join('\n')}`,
                      ];
                  handleExportWord(lines.filter(Boolean).join('\n\n'), `${isParseMode ? '政策解析' : '政策校准'}_${currentScene?.label}`);
                }}
                className="flex items-center gap-1 px-2.5 py-1.5 rounded-md text-[11px] text-[var(--pc-text-subtle)] hover:text-[var(--pc-text-primary)] hover:bg-[var(--pc-hover)] border border-[var(--pc-border)] transition-colors"
              >
                <FileDown className="w-3 h-3" /> Word
              </button>
              {/* 存入知识库：解析结果存政策文件，分析报告存地方知识 */}
              <button
                onClick={async () => {
                  const { addPolicyDoc, addLocalKnowledge, removeLocalKnowledge, removePolicyDoc, addNotification } = useAppStore.getState();
                  const now = new Date().toISOString().slice(0, 10);
                  if (isParseMode) {
                    const el = displayResult.docElements;
                    const title = el?.title || targetFile?.name || `政策文件_${now}`;
                    const content = [
                      el?.summary || '',
                      (el?.coreObjectives || []).join('\n'),
                      (el?.keyRequirements || []).join('\n'),
                    ].filter(Boolean).join('\n');
                    const tempId = `parsed_${Date.now()}`;
                    try {
                      const saved = await api.createPolicyDoc({ title, category: el?.domain || '政策文件', level: el?.policyLevel || 'other', issueDate: el?.date || now, source: el?.issuer || '解析导入', content }) as { id?: string };
                      addPolicyDoc({ id: saved?.id || tempId, title, category: el?.domain || '政策文件', level: el?.policyLevel || 'other', issueDate: el?.date || now, effectiveDate: now, source: el?.issuer || '解析导入', tags: [], content });
                      addNotification({ title: '已存入知识库', body: `「${title}」已保存到政策文件`, type: 'success' });
                    } catch (err) {
                      removePolicyDoc(tempId);
                      addNotification({ title: '存入知识库失败', body: err instanceof Error ? err.message : '服务端写入失败', type: 'error' });
                    }
                  } else {
                    const title = `${currentScene?.label}报告_${now}`;
                    const content = [
                      `场景：${currentScene?.label}`,
                      `风险等级：${displayResult.riskLevel || '-'}  风险评分：${displayResult.riskScore ?? '-'}/100`,
                      `摘要：${displayResult.summary || ''}`,
                      `偏差清单：\n${(displayResult.deviations || []).map((d: any, i: number) => `${i + 1}. [${d.severity}] ${d.type} - ${d.description}`).join('\n')}`,
                      `建议措施：\n${(displayResult.suggestions || []).map((s: any, i: number) => `${i + 1}. ${s.category}：${s.content}`).join('\n')}`,
                    ].join('\n\n');
                    const tempId = `analysis_${Date.now()}`;
                    try {
                      const saved = await api.createKnowledge({ category: '分析报告', title, content, source: '任务分析', scope: 'personal' }) as { id?: string };
                      addLocalKnowledge({ id: saved?.id || tempId, category: '分析报告', title, content, source: '任务分析', updatedAt: now, scope: 'personal' });
                      addNotification({ title: '已存入知识库', body: `「${title}」已保存到地方知识`, type: 'success' });
                    } catch (err) {
                      removeLocalKnowledge(tempId);
                      addNotification({ title: '存入知识库失败', body: err instanceof Error ? err.message : '服务端写入失败', type: 'error' });
                    }
                  }
                }}
                className="flex items-center gap-1 px-2.5 py-1.5 rounded-md text-[11px] text-[var(--pc-text-primary)] hover:text-[var(--pc-text-primary)] hover:bg-[var(--pc-accent-soft)] border border-[var(--pc-border)] transition-colors"
              >
                <Database className="w-3 h-3" /> 存入知识库
              </button>
            </div>
          </div>
        </div>

        {/* 结果内容：结论先行 + 分区导航，与任务记录详情页同源 */}
        <div className="px-5 pb-6">
          {displayResult && <AnalysisReport result={displayResult} fileName={taskTitle} />}
        </div>
      </div>
    );
  }

  /* ═══════════════════════════════════════════════
     主界面：任务核心面板
     ═══════════════════════════════════════════════ */
  return (
    <div className="min-h-full flex flex-col items-center justify-center py-8 px-8">
      <div className="w-full max-w-[820px] flex flex-col gap-5">

        {/* ── 统一工作区：校准 / 材料 / 对话 三个模式共用上传与描述输入 ── */}
        <WorkbenchModeSwitch />

        {/* ── 子任务标签（材料生成后隐藏）── */}
        {!(activeModule === 'material' && chatMessages.length > 0) && (
        <div className="flex flex-wrap justify-center gap-2">
          {currentSceneList.map((scene) => {
            const Icon = scene.icon;
            const active = selectedScene === scene.id;
            return (
              <button
                key={scene.id}
                onClick={() => { setSelectedScene(scene.id); setBaselineFile(null); setTargetFile(null); }}
                className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-[12.5px] font-medium border transition-all ${
                  active
                    ? 'border-[var(--pc-accent)]/40 bg-[var(--pc-accent-soft)] text-[var(--pc-accent)]'
                    : 'border-[var(--pc-border)] bg-[var(--pc-card)] text-[var(--pc-text-subtle)] hover:border-[var(--pc-border-focus)] hover:text-[var(--pc-text-primary)]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {scene.label}
              </button>
            );
          })}
        </div>
        )}

        {/* ── 主任务卡片：统一 Composer，三种模式共用一套输入框架与底部工具栏 ── */}
        {!(activeModule === 'material' && chatMessages.length > 0) && (
          <UnifiedComposer
            mode={activeModule}
            scene={selectedScene}
            value={chatInput}
            onChange={setChatInput}
            onSend={handleSend}
            loading={activeModule === 'policy' ? loading : materialLoading}
            canSend={activeModule === 'policy'
              ? canAnalyze()
              : (!!(chatInput.trim() || targetFile) && !!hasApiKey && !materialLoading)}
            sendLabel={activeModule === 'policy' ? '开始分析' : '生成材料'}
            header={<>
              {/* 基准文件（场景A/C/D/E需要） */}
              {activeModule === 'policy' && (currentScene as any)?.needsBaseline && (
                <>
                  <input ref={baselineInputRef} type="file" accept=".pdf,.doc,.docx,.txt,.md" onChange={(e) => e.target.files?.[0] && setBaselineFile(e.target.files[0])} className="hidden" />
                  {renderFileTag(baselineFile, () => setBaselineFile(null))}
                  {!baselineFile && (
                    <button
                      onClick={() => baselineInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-dashed border-[var(--pc-border-focus)] text-[12px] text-[var(--pc-text-subtle)] hover:border-[var(--pc-accent)]/50 hover:text-[var(--pc-accent)] hover:bg-[var(--pc-accent-soft)] transition-colors"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      {(currentScene as any)?.baselineLabel || '基准文件'}
                    </button>
                  )}
                </>
              )}

              {/* 目标/分析文件（场景A/B/C需要） */}
              {activeModule === 'policy' && (currentScene as any)?.needsTarget && (
                <>
                  <input ref={targetInputRef} type="file" accept=".pdf,.doc,.docx,.txt,.md" onChange={(e) => e.target.files?.[0] && setTargetFile(e.target.files[0])} className="hidden" />
                  {renderFileTag(targetFile, () => setTargetFile(null))}
                  {!targetFile && (
                    <button
                      onClick={() => targetInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-dashed border-[var(--pc-border-focus)] text-[12px] text-[var(--pc-text-subtle)] hover:border-[var(--pc-accent)]/50 hover:text-[var(--pc-accent)] hover:bg-[var(--pc-accent-soft)] transition-colors"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      {(currentScene as any)?.targetLabel || '分析文件'}
                    </button>
                  )}
                </>
              )}

              {/* 材料模式文件 */}
              {activeModule === 'material' && (
                <>
                  <input ref={targetInputRef} type="file" accept=".pdf,.doc,.docx,.txt,.md" onChange={(e) => e.target.files?.[0] && setTargetFile(e.target.files[0])} className="hidden" />
                  {renderFileTag(targetFile, () => setTargetFile(null))}
                  {!targetFile && (
                    <button
                      onClick={() => targetInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-dashed border-[var(--pc-border-focus)] text-[12px] text-[var(--pc-text-subtle)] hover:border-[var(--pc-accent)]/50 hover:text-[var(--pc-accent)] hover:bg-[var(--pc-accent-soft)] transition-colors"
                    >
                      <Paperclip className="w-3.5 h-3.5" />
                      参考文件（可选）
                    </button>
                  )}
                </>
              )}
            </>}
            kbItems={selectedKbItems}
            onKbItemsChange={setSelectedKbItems}
            skillId={selectedAuxSkillId}
            onSkillChange={setSelectedAuxSkillId}
            onUpload={() => (activeModule === 'policy' && !(currentScene as any)?.needsTarget
              ? baselineInputRef.current?.click()
              : targetInputRef.current?.click())}
            uploadedFileName={targetFile?.name}
            onClearUpload={() => setTargetFile(null)}
            enterToSend={activeModule === 'material'}
          />
        )}

        {/* 错误提示 */}
        {error && (
          <p className="text-[12.5px] text-[var(--pc-danger)] flex items-center justify-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5" /> {error}
          </p>
        )}

        {/* 分析步骤指示器 */}
        {loading && (
          <div className="pc-card pc-shadow rounded-xl px-5 py-4">
            <div className="flex items-center justify-between mb-3">
              <span className="text-[12.5px] font-medium text-[var(--pc-text-primary)]">分析进度</span>
              <span className="text-[12px] text-[var(--pc-accent)] font-medium tabular-nums">{progress}%</span>
            </div>
            <div className="h-1.5 rounded-full bg-[var(--pc-item)] overflow-hidden mb-4">
              <div
                className="h-full rounded-full bg-[var(--pc-accent)] transition-all duration-500"
                style={{ width: `${progress}%` }}
              />
            </div>
            <div className="flex items-center gap-1">
              {[
                { label: '文件上传', threshold: 15 },
                { label: 'AI 解析', threshold: 40 },
                { label: '结构化提取', threshold: 70 },
                { label: '生成报告', threshold: 95 },
              ].map((step, i, arr) => {
                const active = progress >= step.threshold;
                const current = progress >= step.threshold && (i === arr.length - 1 || progress < arr[i + 1].threshold);
                return (
                  <div key={step.label} className="flex items-center flex-1">
                    <div className="flex items-center gap-1.5">
                      <div className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold transition-colors ${
                        active ? 'bg-[var(--pc-accent)] text-[var(--pc-text-inverse)]' : 'bg-[var(--pc-item)] text-[var(--pc-text-subtle)]'
                      }`}>
                        {active ? <CheckCircle2 className="w-3 h-3" /> : i + 1}
                      </div>
                      <span className={`text-[11px] transition-colors ${current ? 'text-[var(--pc-accent)] font-medium' : active ? 'text-[var(--pc-text-secondary)]' : 'text-[var(--pc-text-subtle)]'}`}>
                        {step.label}
                      </span>
                    </div>
                    {i < arr.length - 1 && (
                      <div className={`flex-1 h-px mx-2 transition-colors ${active ? 'bg-[var(--pc-accent)]/40' : 'bg-[var(--pc-border)]'}`} />
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* 材料模式错误提示 */}
        {activeModule === 'material' && materialError && (
          <p className="text-[12.5px] text-[var(--pc-danger)] flex items-center justify-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5" /> {materialError}
          </p>
        )}

        {/* 材料模式对话记录 */}
        {activeModule === 'material' && chatMessages.length > 0 && (
          <div className="bg-[var(--pc-card)] border border-[var(--pc-border)] rounded-2xl overflow-hidden">
            <div className="px-5 py-3 border-b border-[var(--pc-border)] flex items-center gap-2">
              <Bot className="w-4 h-4 text-[var(--pc-accent)]" />
              <span className="text-[13px] font-medium text-[var(--pc-text-primary)]">AI 助手</span>
              {lastGeneratedContent && (
                <div className="ml-auto flex gap-1.5">
                  <button
                    onClick={() => handleExportWord(lastGeneratedContent, currentScene?.label)}
                    className="flex items-center gap-1 px-2 py-0.5 rounded text-[11px] bg-[var(--pc-item)] text-[var(--pc-text-subtle)] hover:text-[var(--pc-accent)] border border-[var(--pc-border)] transition-colors"
                  >
                    <FileDown className="w-3 h-3" /> 导出Word
                  </button>
                  <button
                    onClick={async () => {
                      const { addLocalKnowledge, addNotification } = useAppStore.getState();
                      const now = new Date().toISOString().slice(0, 10);
                      const title = `${currentScene?.label || '材料'}_${now}`;
                      try {
                        const saved = await api.createKnowledge({ category: '生成材料', title, content: lastGeneratedContent, source: '材料撰写', scope: 'personal' }) as { id?: string };
                        addLocalKnowledge({ id: saved?.id || `mat_${Date.now()}`, category: '生成材料', title, content: lastGeneratedContent, source: '材料撰写', updatedAt: now, scope: 'personal' });
                        addNotification({ title: '已存入知识库', body: `「${title}」已保存到地方知识`, type: 'success' });
                      } catch (err) {
                        addNotification({ title: '存入知识库失败', body: err instanceof Error ? err.message : '服务端写入失败', type: 'error' });
                      }
                    }}
                    className="flex items-center gap-1 px-2 py-0.5 rounded text-[11px] text-[var(--pc-text-primary)] hover:text-[var(--pc-text-primary)] hover:bg-[var(--pc-accent-soft)] border border-[var(--pc-border)] transition-colors"
                  >
                    <Database className="w-3 h-3" /> 存入知识库
                  </button>
                </div>
              )}
            </div>
            <div className="p-6 space-y-4 max-h-[560px] overflow-auto">
              {chatMessages.map((msg) => (
                <div key={msg.id} className={`group flex gap-2 ${msg.role === 'user' ? 'flex-row-reverse' : ''}`}>
                  <div className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 ${msg.role === 'user' ? 'bg-[var(--pc-accent)]' : 'bg-[var(--pc-accent-soft)]'}`}>
                    {msg.role === 'user' ? (
                      <Sparkles className="w-3 h-3 text-[var(--pc-text-inverse)]" />
                    ) : (
                      <Bot className="w-3 h-3 text-[var(--pc-accent)]" />
                    )}
                  </div>
                  <div className="flex flex-col max-w-[85%]">
                    <div className={`relative rounded-xl text-[12px] leading-relaxed pr-7 ${
                      msg.role === 'user'
                        ? 'px-3 py-2 bg-[var(--pc-accent)] text-[var(--pc-text-inverse)] rounded-tr-sm'
                        : 'px-3 py-2 bg-[var(--pc-item)] text-[var(--pc-text-primary)] rounded-tl-sm'
                    }`}>
                      {msg.role === 'assistant' && msg.content ? (
                        <div className="prose prose-sm max-w-none">
                          <MarkdownContent text={msg.content} />
                          {msg.streaming && <span className="inline-block w-1.5 h-3.5 bg-current animate-pulse ml-0.5" />}
                        </div>
                      ) : (
                        msg.content || <span className="text-[var(--pc-text-subtle)] italic">正在生成...</span>
                      )}
                      {/* 复制按钮 */}
                      {msg.content && (
                        <button
                          onClick={() => navigator.clipboard.writeText(msg.content)}
                          className={`absolute top-1.5 right-1.5 p-1 rounded-md opacity-60 group-hover:opacity-100 transition-opacity ${
                            msg.role === 'user' ? 'hover:bg-[var(--pc-hover)]' : 'hover:bg-[var(--pc-hover)]'
                          }`}
                          title="复制内容"
                        >
                          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
                        </button>
                      )}
                    </div>
                    {/* 时间戳 */}
                    <span className={`text-[10px] text-[var(--pc-text-subtle)] mt-0.5 ${msg.role === 'user' ? 'text-right' : ''}`}>
                      {msg.timestamp}
                    </span>
                  </div>
                </div>
              ))}
              <div ref={chatEndRef} />
            </div>
            {/* 统一输入框架：材料「继续修改」与新任务共用同一个 Composer */}
            <div className="border-t border-[var(--pc-border)] bg-[var(--pc-card)] rounded-b-xl px-3 py-2">
              <div className="flex items-center justify-between mb-1">
                <span className="text-[11px] text-[var(--pc-text-subtle)]">{currentScene?.label} · 继续修改</span>
                <button
                  onClick={() => {
                    setChatMessages([]);
                    setLastGeneratedContent('');
                    setRefineInput('');
                    setInputCollapsed(false);
                    setHomeUIState({ chatMessages: [], lastGeneratedContent: '' });
                  }}
                  className="text-[10px] text-[var(--pc-text-subtle)] hover:text-[var(--pc-accent)] transition-colors"
                >
                  重新开始
                </button>
              </div>
              <UnifiedComposer
                mode="adjust"
                scene={selectedScene}
                value={refineInput}
                onChange={setRefineInput}
                onSend={() => {
                  const text = refineInput.trim();
                  if (!text || materialLoading) return;
                  setRefineInput('');
                  handleGenerateMaterial(text);
                }}
                loading={materialLoading}
                canSend={!!refineInput.trim() && !materialLoading}
                sendLabel="继续修改"
                compact
                kbItems={selectedKbItems}
                onKbItemsChange={setSelectedKbItems}
                skillId={selectedAuxSkillId}
                onSkillChange={setSelectedAuxSkillId}
                onUpload={() => targetInputRef.current?.click()}
                enterToSend
              />
            </div>
          </div>
        )}

      </div>
    </div>
  );
}
