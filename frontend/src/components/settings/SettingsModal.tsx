import { useState, useRef, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { useAppStore } from '../../stores/appStore';
import Badge from '../ui/Badge';
import Button from '../ui/Button';
import {
  X,
  Bot,
  Building2,
  Users,
  Shield,
  LogOut,
  Plus,
  Trash2,
  Check,
  AlertTriangle,
  Zap,
  CheckCircle,
  XCircle,
  Loader2,
  ExternalLink,
} from 'lucide-react';
import { api } from '../../utils/api';
import { LOCAL_ENDPOINTS, isLocalProvider, LOCAL_MODEL_DEFAULTS } from '../../config/localEndpoints';
import { CLOUD_PRESETS } from '../../types';
import { activeUsableModel } from '../../utils/model';
import { isModelReady } from '../../utils/model';
import AuditLogPanel from './AuditLogPanel';
import type { ModelConfig, ModelProvider, AppUser } from '../../types';

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
}

const providerInfo: Record<ModelProvider, {
  label: string; brand: string; defaultEndpoint: string; defaultModel: string; docsUrl: string; note?: string;
}> = {
  // 云端四家：端点、模型 ID、Key 地址均按 2026-11-21 官方文档核对，端点为完整请求 URL
  ...Object.fromEntries(CLOUD_PRESETS.map((p) => [p.provider, {
    label: p.label, brand: p.brand, defaultEndpoint: p.apiEndpoint,
    defaultModel: p.model, docsUrl: p.keyUrl, note: p.note,
  }])) as Record<ModelProvider, {
    label: string; brand: string; defaultEndpoint: string; defaultModel: string; docsUrl: string; note?: string;
  }>,
  ollama: { label: 'Ollama 本地模型', brand: 'Ollama', defaultEndpoint: LOCAL_ENDPOINTS.ollama.base + '/v1', defaultModel: LOCAL_MODEL_DEFAULTS.ollama.model, docsUrl: 'https://ollama.com' },
  mlx: { label: 'oMLX 本地模型', brand: 'oMLX', defaultEndpoint: LOCAL_ENDPOINTS.mlx.base + '/v1', defaultModel: LOCAL_MODEL_DEFAULTS.mlx.model, docsUrl: 'https://github.com/ml-explore/MLX' },
  llmstudio: { label: 'LM Studio', brand: 'LM Studio', defaultEndpoint: LOCAL_ENDPOINTS.llmstudio.base + '/v1', defaultModel: LOCAL_MODEL_DEFAULTS.llmstudio.model, docsUrl: 'https://lmstudio.ai' },
  custom: { label: '自定义（OpenAI 兼容）', brand: '自定义', defaultEndpoint: '', defaultModel: '', docsUrl: '' },
};

/** 当前真正生效的模型（active 失效时自动回退首个已接入模型） */
const currentModelInfo = (settings: { models: import('../../types').ModelConfig[]; activeModelIndex: number; enabledModelIndices?: number[] }) =>
  activeUsableModel(settings);

const ROLES: { value: AppUser['role']; label: string; variant: 'danger' | 'warning' | 'default' | 'info' }[] = [
  { value: 'super', label: '超级管理员', variant: 'danger' },
  { value: 'admin', label: '管理员', variant: 'warning' },
  { value: 'operator', label: '操作员', variant: 'default' },
  { value: 'viewer', label: '浏览者', variant: 'info' },
];

type TabId = 'models' | 'profile' | 'users' | 'permissions' | 'audit';
type TestStatus = 'idle' | 'testing' | 'success' | 'fail';

export default function SettingsModal({ open, onClose }: SettingsModalProps) {
  const store = useAppStore();
  const settings = store.settings;
  const models = settings.models || [];
  const activeIndex = settings.activeModelIndex ?? 0;
  const currentUser = store.currentUser;
  const users = store.users;
  const logout = store.logout;

  const isSuper = currentUser.role === 'super';
  const isAdmin = currentUser.role === 'admin' || isSuper;

  const tabs: { id: TabId; label: string; icon: React.ElementType; group?: string }[] = [
    { id: 'models', label: 'AI 模型', icon: Bot, group: '配置' },
    { id: 'profile', label: '我的信息', icon: Building2, group: '配置' },
    ...(isAdmin ? [{ id: 'users' as TabId, label: '用户管理', icon: Users, group: '管理' }] : []),
    { id: 'permissions', label: '权限管理', icon: Shield, group: '管理' },
    { id: 'audit', label: '操作日志', icon: Shield, group: '管理' },
  ];

  const [activeTab, setActiveTab] = useState<TabId>('models');
  const backdropRef = useRef<HTMLDivElement>(null);

  // 模型相关状态
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [editForm, setEditForm] = useState<Partial<ModelConfig>>({});
  const [showAdd, setShowAdd] = useState(false);
  const [newModel, setNewModel] = useState<Partial<ModelConfig>>({
    provider: 'deepseek', name: '', apiKey: '',
    apiEndpoint: providerInfo.deepseek.defaultEndpoint,
    model: providerInfo.deepseek.defaultModel,
  });
  const [testStatus, setTestStatus] = useState<Record<number, TestStatus>>({});
  const [testMessage, setTestMessage] = useState<Record<number, string>>({});
  const [modelFormError, setModelFormError] = useState('');

  /** 统一校验：名称/端点/模型必填；云端模型还必须有 API Key（本地端点可留空） */
  const validateModel = (m: { name?: string; apiEndpoint?: string; model?: string; apiKey?: string; provider?: string }): string => {
    if (!m.name?.trim()) return '请填写模型名称';
    if (!m.apiEndpoint?.trim()) return '请填写 API 端点';
    if (!m.model?.trim()) return '请填写模型 ID';
    const isLocal = m.apiEndpoint.includes('localhost') || m.apiEndpoint.includes('127.0.0.1') || isLocalProvider(m.provider || '');
    if (!isLocal && !m.apiKey?.trim()) return '云端模型请填写 API Key';
    return '';
  };

  const permLevel = (role: string, module: string) =>
    permData?.matrix.find((x) => x.role === role && x.module === module)?.level || 'none';

  const savePermission = async (role: string, module: string, level: string) => {
    setPermError('');
    try {
      await api.savePermission(role, module, level);
      setPermData((prev) => prev ? {
        ...prev,
        matrix: prev.matrix.map((x) => x.role === role && x.module === module ? { ...x, level } : x),
      } : prev);
      const next = (permData?.matrix || []).map((x) => x.role === role && x.module === module ? { ...x, level } : x);
      store.setPermissionData({ matrix: next, departments: permData?.departments || [] });
      store.addNotification({ title: '权限已更新', body: `${role} / ${module} → ${level}，已写入操作日志`, type: 'success' });
    } catch (e) { setPermError(e instanceof Error ? e.message : String(e)); }
  };

  const addDepartment = async () => {
    const name = newDeptName.trim();
    if (!name) return;
    try {
      const { department } = await api.createDepartment(name);
      setPermData((prev) => prev ? { ...prev, departments: [...prev.departments, department] } : prev);
      store.setPermissionData({ matrix: permData?.matrix || [], departments: [...(permData?.departments || []), department] });
      setNewDeptName('');
      store.addNotification({ title: '部门已新增', body: name, type: 'success' });
    } catch (e) { setPermError(e instanceof Error ? e.message : String(e)); }
  };

  const removeDepartment = async (id: string, name: string) => {
    try {
      await api.deleteDepartment(id);
      const depts = (permData?.departments || []).filter((d) => d.id !== id);
      setPermData((prev) => prev ? { ...prev, departments: depts } : prev);
      store.setPermissionData({ matrix: permData?.matrix || [], departments: depts });
      store.addNotification({ title: '部门已停用', body: name, type: 'success' });
    } catch (e) { setPermError(e instanceof Error ? e.message : String(e)); }
  };

  const updateUserField = async (id: string, body: { role?: string; department?: string }) => {
    setUserActionError('');
    try {
      const { user } = await api.updateUser(id, body);
      store.setUsers(users.map((x) => (x.id === id ? { ...x, ...user } : x)));
    } catch (e) { setUserActionError(e instanceof Error ? e.message : String(e)); }
  };

  // 本地模型检测
  const [detecting, setDetecting] = useState(false);
  const [detectedFrameworks, setDetectedFrameworks] = useState<Array<{
    provider: ModelProvider;
    label: string;
    endpoint: string;
    models: Array<{ id: string; name: string }>;
  }>>([]);
  const [detectErrors, setDetectErrors] = useState<Array<{ label: string; endpoint: string; error: string }>>([]);

  // 用户管理
  type PermissionData = {
    roles: Array<{ value: string; label: string }>;
    modules: Array<{ key: string; label: string }>;
    levels: Array<{ value: string; label: string }>;
    matrix: Array<{ role: string; module: string; level: string }>;
    departments: Array<{ id: string; name: string; status: string }>;
  };
  const [permData, setPermData] = useState<PermissionData | null>(null);
  const [permError, setPermError] = useState('');
  const [newDeptName, setNewDeptName] = useState('');
  const [showAddUser, setShowAddUser] = useState(false);
  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);
  const [userActionError, setUserActionError] = useState('');

  // 打开用户管理页签时从后端刷新用户列表
  useEffect(() => {
    if (!open) return;
    api.getPermissions()
      .then((d) => {
        setPermData(d as PermissionData);
        store.setPermissionData({ matrix: (d as PermissionData).matrix, departments: (d as PermissionData).departments });
        setPermError('');
      })
      .catch((e) => setPermError(e instanceof Error ? e.message : String(e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (open && activeTab === 'users' && isAdmin) {
      api.getUsers()
        .then((users) => { store.setUsers(users as AppUser[]); setUserActionError(''); })
        .catch((err) => setUserActionError(`用户列表加载失败：${err instanceof Error ? err.message : String(err)}`));
    }
  }, [open, activeTab]);

  const enabledIndices = useMemo(() => settings.enabledModelIndices || [activeIndex], [settings.enabledModelIndices, activeIndex]);
  // 真实可用性只看已接入模型，不再受幽灵索引影响
  const activeModelCfg = currentModelInfo(settings);
  const hasAnyEnabledKey = !!activeModelCfg;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    if (open) document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const startEdit = (index: number) => { setEditingIndex(index); setEditForm({ ...models[index] }); setModelFormError(''); };
  const saveEdit = () => {
    if (editingIndex === null) return;
    const err = validateModel(editForm);
    if (err) { setModelFormError(err); return; }
    store.updateModel(editingIndex, editForm);
    setEditingIndex(null); setModelFormError('');
  };
  const addModel = () => {
    const err = validateModel(newModel);
    if (err) { setModelFormError(err); return; }
    store.updateSettings({ models: [...models, { provider: newModel.provider || 'custom', name: (newModel.name || '').trim(), apiKey: newModel.apiKey || '', apiEndpoint: newModel.apiEndpoint || '', model: newModel.model || '' }] });
    setModelFormError('');
    setShowAdd(false);
    setNewModel({ provider: 'deepseek', name: '', apiKey: '', apiEndpoint: providerInfo.deepseek.defaultEndpoint, model: providerInfo.deepseek.defaultModel });
  };
  const removeModel = (index: number) => {
    const next = models.filter((_, i) => i !== index);
    store.updateSettings({ models: next });
    if (activeIndex >= next.length) store.setActiveModel(Math.max(0, next.length - 1));
  };
  const testConnection = async (index: number) => {
    const m = models[index];
    const isLocal = ['ollama', 'mlx', 'llmstudio'].includes(m.provider);
    if ((!isLocal && !m.apiKey) || !m.apiEndpoint || !m.model) {
      setTestStatus((s) => ({ ...s, [index]: 'fail' }));
      setTestMessage((s) => ({ ...s, [index]: isLocal ? '请先填写完整配置' : '请先填写完整配置（API Key、地址、模型ID）' }));
      return;
    }
    setTestStatus((s) => ({ ...s, [index]: 'testing' }));
    try {
      const result = await api.testConnection({ apiEndpoint: m.apiEndpoint, apiKey: m.apiKey, model: m.model });
      if (result.success) {
        setTestStatus((s) => ({ ...s, [index]: 'success' }));
        const cleanReply = (result.reply || 'OK').replace(/```[a-z]*\n?/g, '').replace(/```/g, '').replace(/\bmarkdown\b/gi, '').trim();
        setTestMessage((s) => ({ ...s, [index]: `连接成功：${cleanReply}` }));
        store.addNotification({ title: '模型连通性测试通过', body: `${m.name} 连接成功`, type: 'success' });
      } else {
        setTestStatus((s) => ({ ...s, [index]: 'fail' }));
        setTestMessage((s) => ({ ...s, [index]: result.error || '连接失败' }));
      }
    } catch (e) {
      setTestStatus((s) => ({ ...s, [index]: 'fail' }));
      setTestMessage((s) => ({ ...s, [index]: e instanceof Error ? e.message : '网络错误' }));
    }
  };

  // 检测本地模型：走后端代理，浏览器不直连本地端口
  const detectLocalModels = async () => {
    setDetecting(true);
    setDetectedFrameworks([]);
    setDetectErrors([]);
    try {
      const resp = await api.detectLocalModels();
      setDetectedFrameworks(resp.frameworks.map((f) => ({
        provider: f.provider as ModelProvider,
        label: f.label,
        endpoint: f.endpoint,
        models: f.models,
      })));
      setDetectErrors(resp.errors || []);
      const total = resp.frameworks.reduce((sum, f) => sum + f.models.length, 0);
      store.addNotification({
        title: '本地模型检测',
        body: resp.frameworks.length
          ? `检测到 ${resp.frameworks.length} 个框架，共 ${total} 个模型`
          : '未检测到正在运行的本地模型，请确认服务已启动',
        type: resp.frameworks.length ? 'success' : 'warning',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setDetectErrors([{ label: '检测服务', endpoint: '/api/models/detect-local', error: msg }]);
      store.addNotification({ title: '本地模型检测失败', body: msg, type: 'error' });
    } finally {
      setDetecting(false);
    }
  };

  const groupedTabs = tabs.reduce<Record<string, typeof tabs>>((acc, tab) => {
    const g = tab.group || '配置';
    if (!acc[g]) acc[g] = [];
    acc[g].push(tab);
    return acc;
  }, {});

  const modal = (
    <div
      ref={backdropRef}
      className="fixed inset-0 z-[100] flex items-center justify-center"
      style={{ background: 'rgba(0,0,0,0.35)', backdropFilter: 'blur(4px)' }}
      onMouseDown={(e) => { if (e.target === backdropRef.current) onClose(); }}
    >
      <div
        className="relative flex overflow-hidden rounded-2xl shadow-2xl"
        style={{ width: 'min(960px, 94vw)', height: 'min(680px, 90vh)', background: 'var(--pc-bg)' }}
        onMouseDown={(e) => e.stopPropagation()}
      >
        {/* ── 左侧导航 ── */}
        <nav className="flex flex-col shrink-0 bg-[var(--pc-card)]" style={{ width: 200 }}>
          <div className="px-4 pt-5 pb-2">
            <span className="text-sm font-bold text-[var(--pc-text-primary)]">系统设置</span>
          </div>

          <div className="flex-1 overflow-y-auto px-2.5 space-y-4 scrollbar-thin">
            {Object.entries(groupedTabs).map(([group, groupTabs]) => (
              <div key={group}>
                <div className="px-3 pb-1.5 pt-2">
                  <span className="text-[11px] font-semibold text-[var(--pc-text-subtle)] uppercase tracking-wider">{group}</span>
                </div>
                <div className="space-y-0.5">
                  {groupTabs.map((tab) => {
                    const Icon = tab.icon;
                    const active = activeTab === tab.id;
                    return (
                      <button
                        key={tab.id}
                        onClick={() => setActiveTab(tab.id)}
                        className={`w-full flex items-center gap-2.5 px-3 py-1.5 rounded-lg text-[13px] transition-colors text-left ${
                          active
                            ? 'bg-[var(--pc-hover)] text-[var(--pc-text-primary)] font-medium'
                            : 'text-[var(--pc-text-muted)] hover:bg-[var(--pc-hover)]'
                        }`}
                      >
                        <Icon className="w-4 h-4 shrink-0" />
                        <span>{tab.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>

          <div className="px-2.5 pb-3 pt-2">
            <button
              onClick={() => setShowLogoutConfirm(true)}
              className="w-full flex items-center gap-2.5 px-3 py-1.5 rounded-lg text-[13px] text-[var(--pc-text-muted)] hover:bg-[var(--pc-danger-soft)] hover:text-red-500 transition-colors"
            >
              <LogOut className="w-4 h-4 shrink-0" />
              退出登录
            </button>
          </div>
        </nav>

        {/* ── 右侧内容 ── */}
        <div className="flex flex-col flex-1 min-w-0 bg-[var(--pc-card)]">
          <div className="flex items-center justify-between px-8 pt-6 pb-3 shrink-0">
            <h2 className="text-xl font-bold text-[var(--pc-text-primary)]">
              {tabs.find((t) => t.id === activeTab)?.label}
            </h2>
            <button
              onClick={onClose}
              className="w-8 h-8 flex items-center justify-center rounded-lg text-[var(--pc-text-subtle)] hover:text-[var(--pc-text-primary)] hover:bg-[var(--pc-hover)] transition-colors"
              title="关闭 (Esc)"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto px-8 pb-8 scrollbar-thin">

            {/* ── AI 模型 ── */}
            {activeTab === 'models' && (
              <div className="space-y-6">
                {/* 离线/内网使用说明：本地模型在下方模型配置中启用，避免虚假开关 */}
                <section>
                  <div className="pc-section-title mb-2.5">运行模式</div>
                  <div className="bg-[var(--pc-item)] rounded-2xl p-5">
                    <div className="flex items-center gap-3.5">
                      <div className="w-9 h-9 rounded-xl flex items-center justify-center bg-[var(--pc-hover)]">
                        <Shield className="w-4.5 h-4.5 text-[var(--pc-text-secondary)]" />
                      </div>
                      <div>
                        <p className="text-sm font-medium text-[var(--pc-text-primary)]">内网 / 离线使用</p>
                        <p className="text-xs text-[var(--pc-text-muted)] mt-0.5">在下方「模型配置」中启用本地模型（Ollama / LM Studio / MLX）并在分析时选中它，数据即可不出设备。云端模型与联网检索请在内网环境下自行关闭。</p>
                      </div>
                    </div>
                  </div>
                </section>

                {!hasAnyEnabledKey && (
                  <div className="flex items-start gap-3 px-4 py-3 bg-[var(--pc-warning-soft)] rounded-2xl">
                    <AlertTriangle className="w-4 h-4 text-[var(--pc-warning)] mt-0.5 shrink-0" />
                    <div>
                      <p className="text-sm font-medium text-[var(--pc-warning)]">暂无可用模型</p>
                      <p className="text-xs text-[var(--pc-text-muted)] mt-0.5">未配置可用模型时分析、对话、材料生成都会失败。请填写云端模型的 API Key，或点「检测本地模型」后接入探测到的真实模型 ID（本地端点无需密钥，但必须有真实模型 ID）。</p>
                    </div>
                  </div>
                )}

                {/* 模型配置 */}
                <section>
                  <div className="flex items-center justify-between mb-2.5">
                    <div className="pc-section-title">模型配置</div>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={detectLocalModels}
                        disabled={detecting}
                        className="flex items-center gap-1 text-xs font-medium bg-[var(--pc-item)] text-[var(--pc-text-primary)] px-3 py-1.5 rounded-lg hover:bg-[var(--pc-hover)] transition-colors disabled:opacity-50"
                      >
                        {detecting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Zap className="w-3.5 h-3.5" />}
                        检测本地模型
                      </button>
                      <button
                        onClick={() => setShowAdd(true)}
                        className="flex items-center gap-1 text-xs font-medium bg-[var(--pc-accent)] text-[var(--pc-text-inverse)] px-3 py-1.5 rounded-lg hover:bg-[var(--pc-accent-hover)] transition-colors"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        添加模型
                      </button>
                    </div>
                  </div>

                  {/* 本地模型检测结果 */}
                  {(detectedFrameworks.length > 0 || detectErrors.length > 0) && (
                    <div className="mb-4 p-4 bg-[var(--pc-item)] rounded-2xl">
                      {detectedFrameworks.length > 0 && (
                        <>
                          <p className="text-xs font-medium text-[var(--pc-text-primary)] mb-2.5">检测到本地模型框架</p>
                          <div className="space-y-3 mb-3">
                            {detectedFrameworks.map((fw) => (
                              <div key={fw.provider + fw.endpoint} className="bg-[var(--pc-item)] rounded-xl overflow-hidden">
                                <div className="flex items-center justify-between px-3 py-2 border-b border-[var(--pc-border)]/30">
                                  <div className="flex items-center gap-2">
                                    <Badge variant="info">{fw.label}</Badge>
                                    <span className="text-xs text-[var(--pc-text-muted)]">{fw.endpoint}</span>
                                    <span className="text-[11px] text-[var(--pc-text-subtle)]">{fw.models.length} 个模型</span>
                                  </div>
                                </div>
                                <div className="divide-y divide-[var(--pc-border)]/20">
                                  {fw.models.map((m) => (
                                    <div key={m.id} className="flex items-center justify-between px-3 py-2 hover:bg-[var(--pc-hover)]/50 transition-colors">
                                      <span className="text-xs text-[var(--pc-text-primary)] font-mono truncate max-w-[280px]">{m.name}</span>
                                      <button
                                        onClick={() => {
                                          // 原子接入：去重 + 启用 + 设为当前模型；接入后从候选列表移除，
                                          // 同一模型只在「已配置模型」里出现一次，不再上下重复。
                                          const added = store.attachLocalModel({
                                            provider: fw.provider,
                                            name: `${fw.label} · ${m.name}`,
                                            apiKey: '',
                                            apiEndpoint: fw.endpoint,
                                            model: m.id,
                                          });
                                          setDetectedFrameworks((prev) => prev
                                            .map((f) => ({ ...f, models: f.models.filter((x) => x.id !== m.id) }))
                                            .filter((f) => f.models.length > 0));
                                          store.addNotification({
                                            title: added ? '模型已接入' : '模型已在配置中',
                                            body: added
                                              ? `${m.name} 已启用并设为当前模型，可在下方测试连接`
                                              : `${m.name} 已存在，已设为当前模型`,
                                            type: 'success',
                                          });
                                        }}
                                        className="text-xs font-medium text-[var(--pc-accent)] hover:underline shrink-0 ml-3"
                                      >
                                        接入
                                      </button>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            ))}
                          </div>
                        </>
                      )}
                      {/* 探测失败详情 */}
                      {detectErrors.length > 0 && (
                        <div className="space-y-2">
                          <p className="text-xs font-medium text-[var(--pc-text-muted)]">未检测到的服务</p>
                          {detectErrors.map((err, i) => (
                            <div key={i} className="flex items-center gap-2 px-3 py-2 bg-[var(--pc-item)] rounded-xl">
                              <XCircle className="w-3.5 h-3.5 text-red-400 shrink-0" />
                              <span className="text-xs text-[var(--pc-text-muted)] shrink-0">{err.label}</span>
                              <span className="text-[11px] text-[var(--pc-text-subtle)] font-mono truncate">{err.endpoint}</span>
                              <span className="text-[11px] text-red-400 ml-auto shrink-0">{err.error}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {modelFormError && (
                    <div className="mb-3 px-3 py-2 rounded-lg bg-[var(--pc-danger-soft)] text-[12px] text-[var(--pc-danger)]">{modelFormError}</div>
                  )}

                  <div className="space-y-2">
                    {models.length === 0 && (
                      <div className="flex items-center gap-3 py-6 px-4 text-amber-500 bg-[var(--pc-item)] rounded-2xl">
                        <AlertTriangle className="w-5 h-5" />
                        <p className="text-sm">尚未配置任何模型</p>
                      </div>
                    )}
                    {models.map((model, index) => {
                      // 真实可用性：端点 + 模型 ID 必填；占位值（your-、local-model）不算配置；
                      // 本地端点无需 Key，云端必须有 Key 或已测试连接成功。
                      const ts = testStatus[index] || 'idle';
                      // 接入状态单一口径：端点 + 模型 ID 必填，云端需 API Key
                      const isConfigured = isModelReady(model);
                      const info = providerInfo[model.provider];
                      const enabled = isConfigured && enabledIndices.includes(index);
                      return (
                        <div
                          key={index}
                          className={`bg-[var(--pc-item)] rounded-2xl p-4 transition-all ${enabled ? '' : 'opacity-55'}`}
                        >
                          {editingIndex === index ? (
                            <div className="space-y-3">
                              <div className="grid grid-cols-2 gap-3">
                                <div>
                                  <label className="block text-xs text-[var(--pc-text-muted)] mb-1">名称</label>
                                  <input className="w-full px-3 py-2 bg-[var(--pc-item)] border-0 rounded-lg text-sm text-[var(--pc-text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--pc-border-focus)]" value={editForm.name || ''} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} />
                                </div>
                                <div>
                                  <label className="block text-xs text-[var(--pc-text-muted)] mb-1">服务商</label>
                                  <select className="w-full px-3 py-2 bg-[var(--pc-item)] border-0 rounded-lg text-sm text-[var(--pc-text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--pc-border-focus)]" value={editForm.provider || 'custom'} onChange={(e) => {
                                    const p = e.target.value as ModelProvider;
                                    const pi = providerInfo[p];
                                    setEditForm({ ...editForm, provider: p, apiEndpoint: pi.defaultEndpoint, model: pi.defaultModel });
                                  }}>
                                    {Object.entries(providerInfo).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
                                  </select>
                                </div>
                              </div>
                              <div>
                                <label className="block text-xs text-[var(--pc-text-muted)] mb-1">模型 ID</label>
                                <input className="w-full px-3 py-2 bg-[var(--pc-item)] border-0 rounded-lg text-sm text-[var(--pc-text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--pc-border-focus)]" value={editForm.model || ''} onChange={(e) => setEditForm({ ...editForm, model: e.target.value })} />
                              </div>
                              <div>
                                <label className="block text-xs text-[var(--pc-text-muted)] mb-1">API 地址</label>
                                <input className="w-full px-3 py-2 bg-[var(--pc-item)] border-0 rounded-lg text-sm text-[var(--pc-text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--pc-border-focus)]" value={editForm.apiEndpoint || ''} onChange={(e) => setEditForm({ ...editForm, apiEndpoint: e.target.value })} />
                              </div>
                              <div>
                                <label className="block text-xs text-[var(--pc-text-muted)] mb-1">
                                  API Key {['ollama', 'mlx', 'llmstudio'].includes(editForm.provider || '') && <span className="text-[var(--pc-text-subtle)]">（本地模型可留空）</span>}
                                </label>
                                <input type="password" className="w-full px-3 py-2 bg-[var(--pc-item)] border-0 rounded-lg text-sm text-[var(--pc-text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--pc-border-focus)]" value={editForm.apiKey || ''} onChange={(e) => setEditForm({ ...editForm, apiKey: e.target.value })} placeholder={['ollama', 'mlx', 'llmstudio'].includes(editForm.provider || '') ? '（留空即可）' : 'sk-...'} />
                              </div>
                              <div className="flex justify-end gap-2">
                                <Button variant="secondary" size="sm" onClick={() => setEditingIndex(null)}>取消</Button>
                                <Button size="sm" onClick={saveEdit}>保存</Button>
                              </div>
                            </div>
                          ) : (
                            <div>
                              <div className="flex items-center justify-between">
                                <div className="flex items-center gap-3">
                                  <input
                                    type="checkbox"
                                    checked={enabled}
                                    disabled={!isConfigured}
                                    onChange={() => store.toggleModelEnabled(index)}
                                    className="w-4 h-4 rounded border-[var(--pc-border)] cursor-pointer accent-[var(--pc-text-primary)] disabled:opacity-40"
                                    title={isConfigured ? '启用/停用该模型' : '未接入，补齐配置后方可启用'}
                                  />
                                  <div>
                                    <div className="flex items-center gap-2 flex-wrap">
                                      <span
                                        className={`text-sm font-medium cursor-pointer transition-colors ${enabled ? 'text-[var(--pc-text-primary)] hover:text-[var(--pc-text-primary)]' : 'text-[var(--pc-text-muted)]'}`}
                                        onClick={() => enabled && store.setActiveModel(index)}
                                      >
                                        {model.name}
                                      </span>
                                      <Badge variant="info">{info.brand}</Badge>
                                      {isConfigured
                                        ? <Badge variant="success">已接入</Badge>
                                        : <Badge variant="warning">未接入</Badge>}
                                      {activeModelCfg === model && enabled && <Badge variant="success"><Check className="w-3 h-3 mr-1" />默认</Badge>}
                                    </div>
                                    <p className="text-xs text-[var(--pc-text-muted)] mt-0.5">{model.model || '未指定模型'} · {model.apiEndpoint || '未配置地址'}</p>
                                    {info.note && <p className="text-[11px] text-[var(--pc-text-subtle)] mt-0.5">{info.note}</p>}
                                  </div>
                                </div>
                                <div className="flex items-center gap-0.5 shrink-0">
                                  <button
                                    onClick={() => testConnection(index)}
                                    className="flex items-center gap-1 text-xs text-[var(--pc-text-muted)] hover:text-[var(--pc-text-primary)] px-2 py-1.5 rounded-lg hover:bg-[var(--pc-hover)] transition-colors"
                                  >
                                    {ts === 'testing' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Zap className="w-3.5 h-3.5" />}
                                    测试
                                  </button>
                                  <button
                                    onClick={() => startEdit(index)}
                                    className="text-xs text-[var(--pc-text-muted)] hover:text-[var(--pc-text-primary)] px-2 py-1.5 rounded-lg hover:bg-[var(--pc-hover)] transition-colors"
                                  >
                                    编辑
                                  </button>
                                  {models.length > 1 && (
                                    <button
                                      onClick={() => removeModel(index)}
                                      className="p-1.5 rounded-lg hover:bg-[var(--pc-hover)] text-[var(--pc-text-muted)] hover:text-red-500 transition-colors"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                </div>
                              </div>
                              {ts !== 'idle' && (
                                <div className={`mt-2.5 flex items-center gap-2 text-xs px-3 py-1.5 rounded-xl ${ts === 'success' ? 'bg-[var(--pc-hover)]/80 text-[var(--pc-text-primary)]' : ts === 'fail' ? 'bg-[var(--pc-danger-soft)] text-[var(--pc-danger)]' : 'bg-[var(--pc-item)] text-[var(--pc-text-muted)]'}`}>
                                  {ts === 'success' ? <CheckCircle className="w-3.5 h-3.5" /> : ts === 'fail' ? <XCircle className="w-3.5 h-3.5" /> : <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                                  {ts === 'testing' ? '测试中...' : testMessage[index]}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  <div className="mt-4 pt-3">
                    <p className="text-xs text-[var(--pc-text-subtle)] mb-2">获取 API Key（官方控制台 · 端点与模型名已按官方文档预置）</p>
                    <div className="flex flex-wrap gap-2">
                      {CLOUD_PRESETS.map((p) => (
                        <a key={p.provider} href={p.keyUrl} target="_blank" rel="noopener noreferrer"
                          title={`${p.note} 默认模型：${p.model}`}
                          className="flex items-center gap-1 text-xs text-[var(--pc-text-muted)] hover:text-[var(--pc-text-primary)] hover:bg-[var(--pc-hover)] px-2.5 py-1.5 rounded-lg transition-colors">
                          <ExternalLink className="w-3 h-3" />
                          {p.brand}
                        </a>
                      ))}
                    </div>
                    <p className="text-[11px] text-[var(--pc-text-subtle)] mt-2">
                      预设模型：{CLOUD_PRESETS.map((p) => `${p.label} · ${p.model}`).join('　/　')}；填入对应地域的 API Key 即可使用。
                    </p>
                  </div>
                </section>
              </div>
            )}

            {/* ── 我的信息 ── */}
            {activeTab === 'profile' && (
              <section>
                <div className="pc-section-title mb-2.5">我的信息</div>
                <div className="bg-[var(--pc-item)] rounded-2xl p-6 space-y-5">
                  <div className="flex items-center gap-4">
                    <div className="w-14 h-14 rounded-2xl bg-[var(--pc-item)] flex items-center justify-center">
                      <Building2 className="w-7 h-7 text-[var(--pc-text-primary)]" />
                    </div>
                    <div>
                      <p className="text-base font-semibold text-[var(--pc-text-primary)]">{currentUser.name}</p>
                      <p className="text-sm text-[var(--pc-text-muted)]">{currentUser.department}</p>
                    </div>
                    <Badge variant={ROLES.find((r) => r.value === currentUser.role)?.variant || 'default'} className="ml-auto">
                      {ROLES.find((r) => r.value === currentUser.role)?.label || currentUser.role}
                    </Badge>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="px-4 py-3 bg-[var(--pc-item)] rounded-xl">
                      <p className="text-[11px] text-[var(--pc-text-subtle)] uppercase tracking-wider mb-1">用户 ID</p>
                      <p className="text-sm text-[var(--pc-text-primary)] font-mono">{currentUser.id}</p>
                    </div>
                    <div className="px-4 py-3 bg-[var(--pc-item)] rounded-xl">
                      <p className="text-[11px] text-[var(--pc-text-subtle)] uppercase tracking-wider mb-1">权限级别</p>
                      <p className="text-sm text-[var(--pc-text-primary)]">{ROLES.find((r) => r.value === currentUser.role)?.label}</p>
                    </div>
                  </div>
                  <p className="text-xs text-[var(--pc-text-muted)] leading-relaxed">
                    {currentUser.role === 'super' && '您拥有系统最高权限，可管理用户、配置系统、查看所有数据。请谨慎操作。'}
                    {currentUser.role === 'admin' && '您可以管理知识库、执行分析、生成材料，但无法管理用户或修改系统设置。'}
                    {currentUser.role === 'operator' && '您可以执行政策分析、材料撰写，但无法管理知识库或查看日志。'}
                    {currentUser.role === 'viewer' && '您只能查看已有数据和分析结果，无法进行任何编辑操作。'}
                  </p>
                </div>
              </section>
            )}

            {/* ── 用户管理 ── */}
            {activeTab === 'users' && isAdmin && (
              <div className="space-y-6">
                <section>
                  <div className="pc-section-title mb-2.5">概览</div>
                  <div className="grid grid-cols-4 gap-3">
                    {[
                      { icon: Users, color: 'text-[var(--pc-text-primary)]', value: users.length, label: '总用户' },
                      { icon: Shield, color: 'text-[var(--pc-text-primary)]', value: users.filter((u) => u.status === 'active').length, label: '活跃用户' },
                      { icon: Building2, color: 'text-amber-500', value: new Set(users.map((u) => u.department)).size, label: '部门数' },
                      { icon: AlertTriangle, color: 'text-red-500', value: users.filter((u) => u.status === 'disabled').length, label: '禁用用户' },
                    ].map((stat, i) => (
                      <div key={i} className="flex items-center gap-3 px-4 py-3 bg-[var(--pc-item)] rounded-2xl">
                        <stat.icon className={`w-5 h-5 ${stat.color}`} />
                        <div>
                          <p className="text-lg font-bold text-[var(--pc-text-primary)]">{stat.value}</p>
                          <p className="text-[11px] text-[var(--pc-text-muted)]">{stat.label}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                </section>

                <section>
                  <div className="flex items-center justify-between mb-2.5">
                    <div className="pc-section-title">用户列表</div>
                    {isSuper && (
                      <button
                        onClick={() => setShowAddUser(true)}
                        className="flex items-center gap-1 text-xs font-medium bg-[var(--pc-accent)] text-[var(--pc-text-inverse)] px-3 py-1.5 rounded-lg hover:bg-[var(--pc-accent-hover)] transition-colors"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        新增用户
                      </button>
                    )}
                  </div>
                  <div className="bg-[var(--pc-item)] rounded-2xl overflow-hidden">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="text-left">
                          <th className="px-4 py-3 text-[11px] font-semibold text-[var(--pc-text-subtle)] uppercase tracking-wider">用户名</th>
                          <th className="px-4 py-3 text-[11px] font-semibold text-[var(--pc-text-subtle)] uppercase tracking-wider">角色</th>
                          <th className="px-4 py-3 text-[11px] font-semibold text-[var(--pc-text-subtle)] uppercase tracking-wider">部门</th>
                          <th className="px-4 py-3 text-[11px] font-semibold text-[var(--pc-text-subtle)] uppercase tracking-wider">最后登录</th>
                          <th className="px-4 py-3 text-[11px] font-semibold text-[var(--pc-text-subtle)] uppercase tracking-wider">状态</th>
                          {isSuper && <th className="px-4 py-3" />}
                        </tr>
                      </thead>
                      <tbody className="text-[var(--pc-text-secondary)]">
                        {users.map((u) => (
                          <tr key={u.id} className="hover:bg-[var(--pc-hover)] transition-colors">
                            <td className="px-4 py-2.5 font-medium text-[var(--pc-text-primary)]">{u.name}</td>
                            <td className="px-4 py-2.5">
                              {isSuper ? (
                                <select value={u.role} onChange={(e) => void updateUserField(u.id, { role: e.target.value })}
                                  className="px-2 py-1 rounded-md bg-[var(--pc-card)] border border-[var(--pc-border)] text-[11px] text-[var(--pc-text-primary)]">
                                  {ROLES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
                                </select>
                              ) : <Badge variant={ROLES.find((r) => r.value === u.role)?.variant || 'default'}>{ROLES.find((r) => r.value === u.role)?.label || u.role}</Badge>}
                            </td>
                            <td className="px-4 py-2.5">
                              {isSuper ? (
                                <select value={u.department} onChange={(e) => void updateUserField(u.id, { department: e.target.value })}
                                  className="px-2 py-1 rounded-md bg-[var(--pc-card)] border border-[var(--pc-border)] text-[11px] text-[var(--pc-text-primary)]">
                                  {(permData?.departments || []).map((d) => <option key={d.id} value={d.name}>{d.name}</option>)}
                                </select>
                              ) : <span className="text-[var(--pc-text-muted)]">{u.department}</span>}
                            </td>
                            <td className="px-4 py-2.5 text-[var(--pc-text-subtle)] font-mono text-xs">{u.lastLogin || '-'}</td>
                            <td className="px-4 py-2.5"><Badge variant={u.status === 'active' ? 'success' : 'default'}>{u.status === 'active' ? '正常' : '禁用'}</Badge></td>
                            {isSuper && (
                              <td className="px-4 py-2.5 text-right">
                                <button
                                  onClick={async () => {
                                    setUserActionError('');
                                    try {
                                      const { user } = await api.setUserStatus(u.id, u.status === 'active' ? 'disabled' : 'active');
                                      store.setUsers(users.map((x) => (x.id === u.id ? { ...x, status: user.status } : x)));
                                    } catch (err) {
                                      setUserActionError(err instanceof Error ? err.message : '操作失败');
                                    }
                                  }}
                                  className="p-1.5 rounded-lg hover:bg-[var(--pc-hover)] text-[var(--pc-text-subtle)] hover:text-amber-500 transition-colors mr-1"
                                  title={u.status === 'active' ? '禁用' : '启用'}
                                >
                                  <AlertTriangle className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  onClick={async () => {
                                    if (!confirm(`确认删除用户「${u.name}」？该操作不可恢复。`)) return;
                                    setUserActionError('');
                                    try {
                                      await api.deleteUser(u.id);
                                      store.setUsers(users.filter((x) => x.id !== u.id));
                                    } catch (err) {
                                      setUserActionError(err instanceof Error ? err.message : '删除失败');
                                    }
                                  }}
                                  className="p-1.5 rounded-lg hover:bg-[var(--pc-hover)] text-[var(--pc-text-subtle)] hover:text-red-500 transition-colors"
                                  title="删除用户"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {userActionError && (
                    <div className="mt-3 flex items-center gap-2 px-3 py-2 bg-[var(--pc-danger-soft)] rounded-xl text-xs text-[var(--pc-danger)]">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                      {userActionError}
                    </div>
                  )}
                </section>
              </div>
            )}

            {/* ── 权限管理：角色 × 模块开关 + 部门字典（服务端真实配置） ── */}
            {activeTab === 'permissions' && (
              <div className="space-y-5">
                <section>
                  <div className="pc-section-title mb-2.5">角色与权限</div>
                  <div className="bg-[var(--pc-item)] rounded-2xl p-4">
                    {permError && <p className="mb-3 px-3 py-2 rounded-lg bg-[var(--pc-danger-soft)] text-[12px] text-[var(--pc-danger)]">{permError}</p>}
                    {!permData ? (
                      <p className="text-[12px] text-[var(--pc-text-subtle)] py-4">正在加载权限配置…</p>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-[12px] min-w-[560px]">
                          <thead>
                            <tr className="text-[var(--pc-text-subtle)]">
                              <th className="text-left font-medium py-2 pr-3">功能模块</th>
                              {permData.roles.map((r) => <th key={r.value} className="font-medium py-2 px-2 text-center">{r.label}</th>)}
                            </tr>
                          </thead>
                          <tbody>
                            {permData.modules.map((m) => (
                              <tr key={m.key} className="border-t border-[var(--pc-border)]/40">
                                <td className="py-2 pr-3 text-[var(--pc-text-primary)]">{m.label}</td>
                                {permData.roles.map((r) => (
                                  <td key={r.value} className="py-2 px-2 text-center">
                                    <select
                                      value={permLevel(r.value, m.key)}
                                      disabled={!isSuper || r.value === 'super'}
                                      onChange={(e) => void savePermission(r.value, m.key, e.target.value)}
                                      className="w-full px-2 py-1 rounded-md bg-[var(--pc-card)] border border-[var(--pc-border)] text-[11px] text-[var(--pc-text-primary)] disabled:opacity-50"
                                      title={r.value === 'super' ? '超级管理员权限不可下调' : '修改后立即生效'}
                                    >
                                      {permData.levels.map((l) => <option key={l.value} value={l.value}>{l.label}</option>)}
                                    </select>
                                  </td>
                                ))}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                    <p className="text-[11px] text-[var(--pc-text-subtle)] mt-3">「只读」仅可查看，「可编辑」允许生成与写入，「可管理」含用户与配置管理；每次调整写入操作日志，并立即影响菜单与接口。</p>
                  </div>
                </section>

                <section>
                  <div className="pc-section-title mb-2.5">部门字典</div>
                  <div className="bg-[var(--pc-item)] rounded-2xl p-4">
                    <div className="flex flex-wrap gap-1.5 mb-3">
                      {(permData?.departments || []).map((d) => (
                        <span key={d.id} className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[var(--pc-card)] border border-[var(--pc-border)] text-[11.5px] text-[var(--pc-text-primary)]">
                          {d.name}
                          {isSuper && (
                            <button onClick={() => void removeDepartment(d.id, d.name)} className="text-[var(--pc-text-subtle)] hover:text-[var(--pc-danger)]" title="停用部门">
                              <X className="w-3 h-3" />
                            </button>
                          )}
                        </span>
                      ))}
                    </div>
                    {isSuper && (
                      <div className="flex gap-2">
                        <input value={newDeptName} onChange={(e) => setNewDeptName(e.target.value)}
                          onKeyDown={(e) => { if (e.key === 'Enter') void addDepartment(); }}
                          placeholder="新增部门名称" className="flex-1 px-3 py-1.5 rounded-lg bg-[var(--pc-card)] border border-[var(--pc-border)] text-[12px] text-[var(--pc-text-primary)] focus:outline-none" />
                        <Button size="sm" onClick={() => void addDepartment()}><Plus className="w-3.5 h-3.5" />新增部门</Button>
                      </div>
                    )}
                    <p className="text-[11px] text-[var(--pc-text-subtle)] mt-2">用户角色与部门在「用户管理」中按此字典分配；已有成员的部门不可停用。</p>
                  </div>
                </section>
              </div>
            )}

            {/* ── 操作日志 ── */}
            {activeTab === 'audit' && <AuditLogPanel />}

          </div>
        </div>

        {/* ── 浮层：添加模型 ── */}
        {showAdd && (
          <div className="absolute inset-0 z-10 flex items-center justify-center" style={{ background: 'rgba(0,0,0,0.35)', backdropFilter: 'blur(4px)' }}>
            <div className="w-full max-w-lg mx-6 bg-[var(--pc-card)] rounded-2xl shadow-2xl p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-semibold text-[var(--pc-text-primary)]">添加模型</h3>
                <button onClick={() => setShowAdd(false)} className="w-7 h-7 flex items-center justify-center rounded-lg hover:bg-[var(--pc-hover)] text-[var(--pc-text-muted)]"><X className="w-4 h-4" /></button>
              </div>
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-[var(--pc-text-muted)] mb-1">名称 *</label>
                    <input className="w-full px-3 py-2 bg-[var(--pc-item)] border-0 rounded-lg text-sm text-[var(--pc-text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--pc-border-focus)]" value={newModel.name || ''} onChange={(e) => setNewModel({ ...newModel, name: e.target.value })} placeholder="如：DeepSeek" />
                  </div>
                  <div>
                    <label className="block text-xs text-[var(--pc-text-muted)] mb-1">服务商</label>
                    <select className="w-full px-3 py-2 bg-[var(--pc-item)] border-0 rounded-lg text-sm text-[var(--pc-text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--pc-border-focus)]" value={newModel.provider || 'custom'} onChange={(e) => {
                      const p = e.target.value as ModelProvider;
                      const pi = providerInfo[p];
                      setNewModel({ ...newModel, provider: p, apiEndpoint: pi.defaultEndpoint, model: pi.defaultModel });
                    }}>
                      {Object.entries(providerInfo).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
                    </select>
                  </div>
                </div>
                <div>
                  <label className="block text-xs text-[var(--pc-text-muted)] mb-1">模型 ID</label>
                  <input className="w-full px-3 py-2 bg-[var(--pc-item)] border-0 rounded-lg text-sm text-[var(--pc-text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--pc-border-focus)]" value={newModel.model || ''} onChange={(e) => setNewModel({ ...newModel, model: e.target.value })} placeholder={providerInfo[newModel.provider || 'custom'].defaultModel} />
                </div>
                <div>
                  <label className="block text-xs text-[var(--pc-text-muted)] mb-1">API 地址</label>
                  <input className="w-full px-3 py-2 bg-[var(--pc-item)] border-0 rounded-lg text-sm text-[var(--pc-text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--pc-border-focus)]" value={newModel.apiEndpoint || ''} onChange={(e) => setNewModel({ ...newModel, apiEndpoint: e.target.value })} />
                </div>
                <div>
                  <label className="block text-xs text-[var(--pc-text-muted)] mb-1">
                    API Key {['ollama', 'mlx', 'llmstudio'].includes(newModel.provider || '') && <span className="text-[var(--pc-text-subtle)]">（本地模型可留空）</span>}
                  </label>
                  <input type="password" className="w-full px-3 py-2 bg-[var(--pc-item)] border-0 rounded-lg text-sm text-[var(--pc-text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--pc-border-focus)]" value={newModel.apiKey || ''} onChange={(e) => setNewModel({ ...newModel, apiKey: e.target.value })} placeholder={['ollama', 'mlx', 'llmstudio'].includes(newModel.provider || '') ? '（留空即可）' : 'sk-...'} />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <Button variant="secondary" size="sm" onClick={() => setShowAdd(false)}>取消</Button>
                <Button size="sm" onClick={addModel} disabled={!newModel.name?.trim()}>添加</Button>
              </div>
            </div>
          </div>
        )}

        {/* ── 浮层：新增用户 ── */}
        {showAddUser && isSuper && (
          <div className="absolute inset-0 z-10 flex items-center justify-center" style={{ background: 'rgba(0,0,0,0.35)', backdropFilter: 'blur(4px)' }}>
            <AddUserDialog
              onClose={() => { setShowAddUser(false); setUserActionError(''); }}
              onAdd={(user) => { store.setUsers([...users, user]); setShowAddUser(false); }}
              onError={(msg) => setUserActionError(msg)}
            departments={permData?.departments || []}
          />
          </div>
        )}

        {/* ── 浮层：退出登录确认 ── */}
        {showLogoutConfirm && (
          <div className="absolute inset-0 z-10 flex items-center justify-center" style={{ background: 'rgba(0,0,0,0.35)', backdropFilter: 'blur(4px)' }}>
            <div className="w-full max-w-sm mx-6 bg-[var(--pc-card)] rounded-2xl shadow-2xl p-6 space-y-4">
              <div className="flex items-center gap-3">
                <LogOut className="w-5 h-5 text-red-500" />
                <h3 className="text-base font-semibold text-[var(--pc-text-primary)]">确认退出登录</h3>
              </div>
              <p className="text-sm text-[var(--pc-text-muted)]">退出后需要重新输入账号密码登录。确定退出吗？</p>
              <div className="flex justify-end gap-2 pt-1">
                <Button variant="secondary" size="sm" onClick={() => setShowLogoutConfirm(false)}>取消</Button>
                <Button size="sm" onClick={logout}>确认退出</Button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );

  return typeof window !== 'undefined' ? createPortal(modal, document.body) : null;
}

function AddUserDialog({ onClose, onAdd, onError, departments }: { onClose: () => void; onAdd: (user: AppUser) => void; onError: (msg: string) => void; departments: Array<{ id: string; name: string }> }) {
  const [name, setName] = useState('');
  const [role, setRole] = useState<AppUser['role']>('operator');
  const [department, setDepartment] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [localError, setLocalError] = useState('');

  const handleSubmit = async () => {
    if (!name.trim() || !password || submitting) return;
    setSubmitting(true);
    setLocalError('');
    try {
      const { user } = await api.createUser({ name: name.trim(), password, role, department: department.trim() });
      onAdd(user);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '创建失败';
      setLocalError(msg);
      onError(msg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="w-full max-w-md mx-6 bg-[var(--pc-card)] rounded-2xl shadow-2xl p-6 space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-base font-semibold text-[var(--pc-text-primary)]">新增用户</h3>
        <button onClick={onClose} className="w-7 h-7 flex items-center justify-center rounded-lg hover:bg-[var(--pc-hover)] text-[var(--pc-text-muted)]"><X className="w-4 h-4" /></button>
      </div>
      <div className="space-y-3">
        <div>
          <label className="block text-xs text-[var(--pc-text-muted)] mb-1">用户名 *</label>
          <input className="w-full px-3 py-2 bg-[var(--pc-item)] border-0 rounded-lg text-sm text-[var(--pc-text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--pc-border-focus)]" value={name} onChange={(e) => setName(e.target.value)} placeholder="请输入用户名" />
        </div>
        <div>
          <label className="block text-xs text-[var(--pc-text-muted)] mb-1">登录密码 *（至少10位，含大小写字母/数字/特殊字符）</label>
          <input type="password" className="w-full px-3 py-2 bg-[var(--pc-item)] border-0 rounded-lg text-sm text-[var(--pc-text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--pc-border-focus)]" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="设置登录密码" />
          <p className="text-[11px] text-[var(--pc-text-subtle)] mt-1">创建后该用户首次登录将被要求修改密码。</p>
        </div>
        <div>
          <label className="block text-xs text-[var(--pc-text-muted)] mb-1">角色</label>
          <select className="w-full px-3 py-2 bg-[var(--pc-item)] border-0 rounded-lg text-sm text-[var(--pc-text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--pc-border-focus)]" value={role} onChange={(e) => setRole(e.target.value as AppUser['role'])}>
            <option value="super">超级管理员</option>
            <option value="admin">管理员</option>
            <option value="operator">操作员</option>
            <option value="viewer">浏览者</option>
          </select>
        </div>
        <div>
          <label className="block text-xs text-[var(--pc-text-muted)] mb-1">部门</label>
          <select className="w-full px-3 py-2 bg-[var(--pc-item)] border-0 rounded-lg text-sm text-[var(--pc-text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--pc-border-focus)]" value={department} onChange={(e) => setDepartment(e.target.value)}>
            {departments.map((d) => <option key={d.id} value={d.name}>{d.name}</option>)}
          </select>
        </div>
        {localError && (
          <div className="flex items-center gap-2 px-3 py-2 bg-[var(--pc-danger-soft)] rounded-lg text-xs text-[var(--pc-danger)]">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            {localError}
          </div>
        )}
      </div>
      <div className="flex justify-end gap-2 pt-1">
        <Button variant="secondary" onClick={onClose}>取消</Button>
        <Button onClick={handleSubmit} disabled={!name.trim() || !password || submitting}>
          {submitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
          确认新增
        </Button>
      </div>
    </div>
  );
}
