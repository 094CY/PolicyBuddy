import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { AppPage, AppSettings, AnalysisTask, PolicyDoc, LocalKnowledge, WorkData, AppUser, DeptTemplate, IndustryStandard, DocFormat, ModelConfig, ChatSession, Skill, AnalysisResult } from '../types';
import { DEFAULT_MODELS } from '../types';
import { isModelReady, isLegacyPresetPlaceholder } from '../utils/model';
import { api, setCurrentUserId } from '../utils/api';

export type UserRole = 'super' | 'admin' | 'operator' | 'viewer';

export interface CurrentUser {
  id: string;
  name: string;
  role: UserRole;
  department: string;
}

export interface Notification {
  id: string;
  title: string;
  body: string;
  type: 'info' | 'warning' | 'success' | 'error';
  read: boolean;
  createdAt: string;
}

export const ROLE_PERMISSIONS: Record<UserRole, AppPage[]> = {
  super: ['home', 'skills', 'knowledge', 'chat', 'chain', 'settings'],
  admin: ['home', 'skills', 'knowledge', 'chat', 'chain', 'settings'],
  operator: ['home', 'skills', 'knowledge', 'chat', 'chain'],
  viewer: ['home', 'chat', 'chain'],
};

export interface HomeUIState {
  activeModule: 'policy' | 'material' | 'chat';
  selectedScene: string;
  showResult: boolean;
  result: AnalysisResult | null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  chainResult: any | null;   // 政策链分析结果，恢复历史时使用
  lastGeneratedContent: string;
  chatMessages: Array<{ id: string; role: 'user' | 'assistant'; content: string; timestamp: string }>;
  /** 正在从后端拉取任务记录详情（历史记录点击后的异步加载态） */
  restoringTaskId: string | null;
  /** 当前查看的任务记录元信息（结果页头部展示用） */
  viewingTask: { id: string; fileName: string; scene: string; createdAt: string; createdBy?: string } | null;
}

const DEFAULT_HOME_UI_STATE: HomeUIState = {
  activeModule: 'policy',
  selectedScene: 'A',
  showResult: false,
  result: null,
  chainResult: null,
  lastGeneratedContent: '',
  chatMessages: [],
  restoringTaskId: null,
  viewingTask: null,
};

/** 模型状态单一事实源：去重 + 清理历史空壳 + 索引恒指向真实可用模型 */
function syncModelIndices(s: AppSettings): AppSettings {
  const usable = (s.models || [])
    .map((m, i) => ({ m, i }))
    .filter(({ m }) => isModelReady(m))
    .map(({ i }) => i);
  const kept = (s.enabledModelIndices || []).filter((i) => usable.includes(i));
  const enabled = kept.length ? kept : usable;
  const active = usable.includes(s.activeModelIndex) ? s.activeModelIndex : (usable[0] ?? 0);
  return { ...s, activeModelIndex: active, enabledModelIndices: Array.from(new Set(enabled)) };
}

function normalizeSettings(input: AppSettings): AppSettings {
  const seen = new Set<string>();
  const models = (Array.isArray(input.models) ? input.models : []).filter((m) => {
    if (!m || typeof m.model !== 'string') return false;
    // 历史版本把 8 个无 Key 预置模型写进 localStorage，这里一次性清除；
    // 用户正在编辑、尚未填完 Key 的自建配置保留，在设置页标为「未接入」。
    if (isLegacyPresetPlaceholder(m)) return false;
    const key = `${m.provider || ''}|${m.apiEndpoint || ''}|${m.model}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return syncModelIndices({ ...input, models });
}

interface AppState {
  // ── 认证状态 ──
  isAuthenticated: boolean;
  currentUser: CurrentUser;
  loginLoading: boolean;
  loginError: string;
  mustChangePassword: boolean;

  // ── 应用状态 ──
  currentPage: AppPage;
  sidebarCollapsed: boolean;
  settingsModalOpen: boolean;
  settings: AppSettings;
  tasks: AnalysisTask[];
  policyDocs: PolicyDoc[];
  localKnowledges: LocalKnowledge[];
  workDatas: WorkData[];
  notifications: Notification[];
  users: AppUser[];
  templates: any[];
  deptTemplates: DeptTemplate[];
  industryStds: IndustryStandard[];
  docFormats: DocFormat[];
  chatSessions: ChatSession[];
  activeChatSessionId: string | null;
  activeTaskId: string | null;  // 当前正在查看的任务 id
  skills: Skill[];
  homeUIState: HomeUIState;

  // ── Actions ──
  login: (name: string, password: string) => Promise<boolean>;
  logout: () => void;
  changePassword: (oldPassword: string, newPassword: string) => Promise<boolean>;
  checkAuth: () => Promise<void>;
  refreshPermissions: () => Promise<void>;
  loadAllData: () => Promise<void>;
  canAccess: (page: AppPage) => boolean;
  setPage: (page: AppPage) => void;
  openSettingsModal: () => void;
  closeSettingsModal: () => void;
  /** 从任务列表恢复某次分析结果到 homeUIState，用于任务记录"查看"跳转 */
  toggleSidebar: () => void;
  updateSettings: (settings: Partial<AppSettings>) => void;
  updateModel: (index: number, updates: Partial<ModelConfig>) => void;
  setActiveModel: (index: number) => void;
  toggleModelEnabled: (index: number) => void;
  /** 探测到的本地模型一键接入：去重 + 启用 + 设为当前模型，返回是否新增 */
  attachLocalModel: (cfg: ModelConfig) => boolean;
  addTask: (task: AnalysisTask) => void;
  updateTask: (id: string, updates: Partial<AnalysisTask>) => void;
  removeTask: (id: string) => void;
  archiveTaskToBackend: (task: AnalysisTask) => void;
  setPolicyDocs: (docs: PolicyDoc[]) => void;
  addPolicyDoc: (doc: PolicyDoc) => void;
  removePolicyDoc: (id: string) => void;
  setLocalKnowledges: (items: LocalKnowledge[]) => void;
  addLocalKnowledge: (item: LocalKnowledge) => void;
  removeLocalKnowledge: (id: string) => void;
  setWorkDatas: (items: WorkData[]) => void;
  addWorkData: (item: WorkData) => void;
  removeWorkData: (id: string) => void;
  toggleTheme: () => void;
  setUsers: (users: AppUser[]) => void;
  permissionMatrix: Array<{ role: string; module: string; level: string }>;
  departments: Array<{ id: string; name: string; status: string }>;
  setPermissionData: (data: { matrix: Array<{ role: string; module: string; level: string }>; departments: Array<{ id: string; name: string; status: string }> }) => void;
  addNotification: (n: Omit<Notification, 'id' | 'read' | 'createdAt'>) => void;
  markAllRead: () => void;
  markRead: (id: string) => void;
  setDeptTemplates: (items: DeptTemplate[]) => void;
  addDeptTemplate: (item: DeptTemplate) => void;
  removeDeptTemplate: (id: string) => void;
  setIndustryStds: (items: IndustryStandard[]) => void;
  addIndustryStd: (item: IndustryStandard) => void;
  removeIndustryStd: (id: string) => void;
  setDocFormats: (items: DocFormat[]) => void;
  addDocFormat: (item: DocFormat) => void;
  removeDocFormat: (id: string) => void;
  setChatSessions: (sessions: ChatSession[]) => void;
  addChatSession: (session: ChatSession) => void;
  removeChatSession: (id: string) => void;
  setActiveChatSessionId: (id: string | null) => void;
  setActiveTaskId: (id: string | null) => void;
  setSkills: (skills: Skill[]) => void;
  toggleSkillActive: (id: string, active: boolean) => Promise<void>;
  addSkill: (skill: Skill) => void;
  removeSkill: (id: string) => void;
  setHomeUIState: (state: Partial<HomeUIState>) => void;
  resetHomeUIState: () => void;
  restoreTaskResult: (taskId: string) => void;
  /** 恢复任务记录：本地无缓存结果时从后端拉取详情再渲染 */
  restoreTaskFromBackend: (taskId: string) => Promise<void>;
}

const DEFAULT_SETTINGS: AppSettings = {
  models: DEFAULT_MODELS,
  activeModelIndex: 0,
  enabledModelIndices: [],
  theme: 'dark',
  language: 'zh',
};

export const useAppStore = create<AppState>()(
  persist(
    (set, get) => ({
      // ── 初始状态 ──
      isAuthenticated: false,
      currentUser: { id: '', name: '未登录', role: 'viewer', department: '' },
      loginLoading: false,
      loginError: '',
      mustChangePassword: false,
      currentPage: 'home',
      sidebarCollapsed: false,
      settingsModalOpen: false,
      settings: DEFAULT_SETTINGS,
      tasks: [],
      policyDocs: [],
      localKnowledges: [],
      workDatas: [],
      notifications: [],
      templates: [],
      users: [],
      deptTemplates: [],
      industryStds: [],
      docFormats: [],
      chatSessions: [],
      activeChatSessionId: null,
      activeTaskId: null,
      skills: [],
      permissionMatrix: [],
      departments: [],
      homeUIState: DEFAULT_HOME_UI_STATE,

      // ── 登录 ──
      login: async (name: string, password: string) => {
        set({ loginLoading: true, loginError: '' });
        try {
          const user = await api.login(name, password);
          setCurrentUserId(user.token); // 后续所有请求自动携带签名令牌
          set({
            isAuthenticated: true,
            currentUser: { id: user.id, name: user.name, role: user.role as UserRole, department: user.department || '' },
            loginLoading: false,
            loginError: '',
            mustChangePassword: Boolean(user.mustChangePassword),
          });
          await get().loadAllData();
          await get().refreshPermissions();
          return true;
        } catch (err) {
          set({ loginLoading: false, loginError: err instanceof Error ? err.message : '登录失败' });
          return false;
        }
      },

      logout: () => {
        const { currentUser } = get();
        api.logout(currentUser.id, currentUser.name).catch((e) => console.warn('[Store] 登出接口调用失败（本地登出继续）', e));
        setCurrentUserId(null); // 清除全局认证
        set({
          isAuthenticated: false,
          currentUser: { id: '', name: '未登录', role: 'viewer', department: '' },
          currentPage: 'home',
          mustChangePassword: false,
          settingsModalOpen: false,
        });
      },

      changePassword: async (oldPassword: string, newPassword: string) => {
        const { currentUser } = get();
        if (!currentUser.id) return false;
        try {
          const result = await api.changePassword({ userId: currentUser.id, oldPassword, newPassword });
          if (result.token) setCurrentUserId(result.token);
          set({ mustChangePassword: false, loginError: '' });
          return true;
        } catch (err) {
          set({ loginError: err instanceof Error ? err.message : '修改密码失败' });
          return false;
        }
      },

      refreshPermissions: async () => {
        try {
          const data = await api.getPermissions();
          set({ permissionMatrix: data.matrix, departments: data.departments });
        } catch (e) {
          console.warn('[Store] 权限矩阵加载失败，使用本地兜底', e);
        }
      },

      checkAuth: async () => {
        const { currentUser } = get();
        if (!currentUser.id) { set({ isAuthenticated: false }); return; }
        try {
          const user = await api.getMe();
          setCurrentUserId(localStorage.getItem('pb_auth_token')); // 会话恢复后重新注入全局认证
          set({
            isAuthenticated: true,
            currentUser: { id: user.id, name: user.name, role: user.role as UserRole, department: user.department || '' },
            mustChangePassword: Boolean(user.mustChangePassword),
          });
          await get().loadAllData();
          await get().refreshPermissions();
        } catch {
          setCurrentUserId(null);
          set({ isAuthenticated: false, currentUser: { id: '', name: '未登录', role: 'viewer', department: '' }, mustChangePassword: false });
        }
      },

      // ── 从后端加载所有数据 ──
      loadAllData: async () => {
        try {
          const [policyDocs, localKnowledges, workDatas, templates, deptTemplates, industryStds, docFormats, skills] = await Promise.all([
            api.getPolicyDocs() as Promise<PolicyDoc[]>,
            api.getLocalKnowledge() as Promise<LocalKnowledge[]>,
            api.getWorkData() as Promise<WorkData[]>,
            api.getTemplates() as Promise<any[]>,
            api.getDeptTemplates() as Promise<any[]>,
            api.getIndustryStds() as Promise<any[]>,
            api.getDocFormats() as Promise<any[]>,
            api.getSkills() as Promise<Skill[]>,
          ]);
          set({
            templates: templates || [],
            policyDocs: policyDocs || [],
            localKnowledges: localKnowledges || [],
            workDatas: workDatas || [],
            deptTemplates: deptTemplates || [],
            industryStds: industryStds || [],
            docFormats: docFormats || [],
            skills: Array.isArray(skills) ? skills : [],
          });
        } catch (err) {
          const msg = err instanceof Error ? err.message : '数据加载失败';
          console.error('[Store] 加载数据失败:', err);
          get().addNotification({ title: '数据加载失败', body: msg, type: 'error' });
        }
        // 用户列表（审批人选择等场景依赖；失败不阻塞）
        try {
          const users = await api.getUsers() as AppUser[];
          set({ users: users || [] });
        } catch {
          // 非 admin 角色或服务异常时保持空数组
        }
        // 任务记录列表：后端 SQLite 为唯一权威数据源。
        // 不再合并 localStorage 里独有的旧任务——那些记录服务端已不存在、详情也拉不到，
        // 混进列表会造成「点记录打不开 / 跳回新建表单」的幽灵记录。
        try {
          const tasks = await api.getTaskList() as AnalysisTask[];
          set({ tasks });
        } catch (e) {
          // 后端不可用时保持已有列表，并明确告警，不伪造数据
          console.warn('[App] 任务列表加载失败，保持当前列表', e);
        }
      },

      // ── 页面和布局 ──
      setPage: (page) => set({ currentPage: page }),
      openSettingsModal: () => set({ settingsModalOpen: true }),
      closeSettingsModal: () => set({ settingsModalOpen: false }),

      toggleSidebar: () => set((state) => ({ sidebarCollapsed: !state.sidebarCollapsed })),

      // ── 设置 ──
      updateSettings: (patch) => set((state) => {
        const next = { ...state.settings, ...patch };
        return { settings: patch.models ? syncModelIndices(next) : next };
      }),
      updateModel: (index, updates) => set((state) => {
        const models = [...state.settings.models];
        models[index] = { ...models[index], ...updates };
        return { settings: syncModelIndices({ ...state.settings, models }) };
      }),
      setActiveModel: (index) => set((state) => {
        // 未接入/不可用的模型不能被设为当前
        if (!isModelReady(state.settings.models[index])) return state;
        return {
          settings: {
            ...state.settings,
            activeModelIndex: index,
            enabledModelIndices: Array.from(new Set([...(state.settings.enabledModelIndices || []), index])),
          },
        };
      }),
      toggleModelEnabled: (index: number) => set((state) => {
        const current = state.settings.enabledModelIndices || [];
        const next = current.includes(index)
          ? current.filter((i) => i !== index)
          : [...current, index];
        if (next.length === 0) return { settings: state.settings };
        return { settings: syncModelIndices({ ...state.settings, enabledModelIndices: next }) };
      }),
      toggleTheme: () => set((state) => ({
        settings: { ...state.settings, theme: state.settings.theme === 'dark' ? 'light' : 'dark' },
      })),

      attachLocalModel: (cfg) => {
        let added = false;
        set((state) => {
          const prev = normalizeSettings(state.settings);
          const models = [...prev.models];
          let index = models.findIndex((m) =>
            m.provider === cfg.provider && m.apiEndpoint === cfg.apiEndpoint && m.model === cfg.model);
          if (index < 0) {
            models.push(cfg);
            index = models.length - 1;
            added = true;
          }
          return {
            settings: {
              ...prev,
              models,
              activeModelIndex: index,
              enabledModelIndices: Array.from(new Set([...(prev.enabledModelIndices || []), index])),
            },
          };
        });
        return added;
      },

      // ── 分析任务 ──
      addTask: (task) => set((state) => ({ tasks: [task, ...state.tasks] })),
      updateTask: (id, updates) => set((state) => ({
        tasks: state.tasks.map((t) => (t.id === id ? { ...t, ...updates } : t)),
      })),
      removeTask: (id) => {
        // 同步删除后端记录（policy 任务含上传文件清理）；失败不阻塞本地删除但必须告知
        api.deleteTask(id).catch((e) => {
          console.warn('[Store] 服务端任务删除失败', id, e);
          get().addNotification({ title: '服务端删除失败', body: '界面已移除该任务，但服务端记录可能残留，请稍后在任务记录中重试', type: 'error' });
        });
        set((state) => ({ tasks: state.tasks.filter((t) => t.id !== id) }));
      },
      /** chain/material 任务归档到后端 SQLite（幂等） */
      archiveTaskToBackend: (task) => {
        api.archiveTask(task as unknown as Record<string, unknown>)
          .catch((err) => console.error('[Store] 任务归档失败:', err));
      },

      // ── 政策文件 ──
      setPolicyDocs: (docs) => set({ policyDocs: docs }),
      addPolicyDoc: (doc) => set((state) => ({ policyDocs: [...state.policyDocs, doc] })),
      removePolicyDoc: (id) => set((state) => ({ policyDocs: state.policyDocs.filter((d) => d.id !== id) })),

      // ── 地方知识 ──
      setLocalKnowledges: (items) => set({ localKnowledges: items }),
      addLocalKnowledge: (item) => set((state) => ({ localKnowledges: [...state.localKnowledges, item] })),
      removeLocalKnowledge: (id) => set((state) => ({ localKnowledges: state.localKnowledges.filter((i) => i.id !== id) })),

      // ── 工作数据 ──
      setWorkDatas: (items) => set({ workDatas: items }),
      addWorkData: (item) => set((state) => ({ workDatas: [...state.workDatas, item] })),
      removeWorkData: (id) => set((state) => ({ workDatas: state.workDatas.filter((d) => d.id !== id) })),

      // ── 通知管理 ──
      addNotification: (n) => set((state) => ({
        notifications: [
          { ...n, id: `n_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`, read: false, createdAt: new Date().toISOString() },
          ...state.notifications,
        ].slice(0, 50),
      })),
      markAllRead: () => set((state) => ({
        notifications: state.notifications.map((n) => ({ ...n, read: true })),
      })),
      markRead: (id) => set((state) => ({
        notifications: state.notifications.map((n) => n.id === id ? { ...n, read: true } : n),
      })),

      // ── 权限判断 ──
      canAccess: (page) => {
        const { currentUser, permissionMatrix } = get();
        if (permissionMatrix.length > 0) {
          const module = page === 'chat' ? 'tasks' : page;
          const row = permissionMatrix.find((p) => p.role === currentUser.role && p.module === module);
          return !!row && row.level !== 'none';
        }
        return ROLE_PERMISSIONS[currentUser.role as UserRole]?.includes(page) ?? false;
      },

      setPermissionData: (data) => set({ permissionMatrix: data.matrix, departments: data.departments }),

      // ── 用户管理 ──
      setUsers: (users) => set({ users }),

      // ── 科室模板 ──
      setDeptTemplates: (items) => set({ deptTemplates: items }),
      addDeptTemplate: (item) => set((state) => ({ deptTemplates: [...state.deptTemplates, item] })),
      removeDeptTemplate: (id) => set((state) => ({ deptTemplates: state.deptTemplates.filter((i) => i.id !== id) })),

      // ── 行业标准 ──
      setIndustryStds: (items) => set({ industryStds: items }),
      addIndustryStd: (item) => set((state) => ({ industryStds: [...state.industryStds, item] })),
      removeIndustryStd: (id) => set((state) => ({ industryStds: state.industryStds.filter((i) => i.id !== id) })),

      // ── 文件规范 ──
      setDocFormats: (items) => set({ docFormats: items }),
      addDocFormat: (item) => set((state) => ({ docFormats: [...state.docFormats, item] })),
      removeDocFormat: (id) => set((state) => ({ docFormats: state.docFormats.filter((i) => i.id !== id) })),

      // ── 会话管理 ──
      setChatSessions: (sessions) => set({ chatSessions: sessions }),
      addChatSession: (session) => set((state) => ({ chatSessions: [session, ...state.chatSessions] })),
      removeChatSession: (id) => set((state) => ({ chatSessions: state.chatSessions.filter((s) => s.id !== id) })),
      setActiveChatSessionId: (id) => set({ activeChatSessionId: id }),
      setActiveTaskId: (id) => set({ activeTaskId: id }),

      // ── 技能 ──
      setSkills: (skills) => set({ skills }),
      toggleSkillActive: async (id, active) => {
        try {
          await api.toggleSkill(id, active);
          set((state) => ({
            skills: state.skills.map((s) => (s.id === id ? { ...s, active } : s)),
          }));
        } catch (err) {
          console.error('[Store] 切换技能状态失败:', err);
          throw err;
        }
      },
      addSkill: (skill) => set((state) => ({ skills: [...state.skills, skill] })),
      removeSkill: (id) => set((state) => ({ skills: state.skills.filter((s) => s.id !== id) })),

      // ── 首页 UI 状态持久化 ──
      setHomeUIState: (updates) => set((state) => ({
        homeUIState: { ...state.homeUIState, ...updates },
      })),
      resetHomeUIState: () => set({ homeUIState: DEFAULT_HOME_UI_STATE }),

      // ── 打开任务记录详情 ──
      // 只设置「当前正在查看哪条记录」，不再改 activeModule / showResult 等新建表单状态。
      // 详情由独立页面 TaskDetailPage 依据 activeTaskId 渲染，与新建任务彻底隔离。
      restoreTaskResult: (taskId) => set((state) => {
        const task = state.tasks.find((t) => t.id === taskId);
        if (!task) return {};
        const viewingTask = {
          id: taskId,
          fileName: task.fileName,
          scene: task.scene || '',
          createdAt: task.createdAt,
          createdBy: task.createdBy || '',
        };
        return {
          activeTaskId: taskId,
          activeChatSessionId: null,
          // 打开任务记录时清空「只读查看会话」态，否则从对话记录切到分析/材料记录主区不会更新
          // 详情页独立渲染，但对齐到对应业务页，保证侧栏导航高亮不错位
          currentPage: (task.taskType || 'policy') === 'chain' ? 'chain' : 'home',
          homeUIState: {
            ...state.homeUIState,
            viewingTask,
            restoringTaskId: null,
          },
        };
      }),

      // ── 打开任务记录详情：先从后端拉取权威详情（列表接口不含 result/extraData） ──
      restoreTaskFromBackend: async (taskId) => {
        // 先进入详情态并设置 loading，主区随即渲染只读详情页，绝不闪现新建表单
        get().restoreTaskResult(taskId);
        set((state) => ({ homeUIState: { ...state.homeUIState, restoringTaskId: taskId } }));
        try {
          const detail = await api.getTaskDetail(taskId);
          const merged = [...get().tasks];
          const idx = merged.findIndex((t) => t.id === taskId);
          const local = idx >= 0 ? merged[idx] : undefined;
          // 过滤历史脏数据：{ errorCode, message } 是错误对象，不是分析结果
          const dr = detail.result as (AnalysisTask['result'] & { errorCode?: string }) | null;
          const cleanResult = dr && !dr.errorCode ? dr : undefined;
          const patched = {
            ...local,
            id: taskId,
            taskType: (detail.taskType || 'policy') as AnalysisTask['taskType'],
            fileName: detail.fileName,
            scene: detail.scene,
            status: (detail.status === 'uploaded' ? 'completed' : detail.status) as AnalysisTask['status'],
            result: cleanResult as AnalysisTask['result'],
            chainData: (detail.extraData?.chainData ?? undefined) as AnalysisTask['chainData'],
            content: detail.extraData?.content || '',
            messages: detail.extraData?.messages || [],
            createdAt: detail.createdAt,
            createdBy: local?.createdBy,
          } as AnalysisTask;
          if (idx >= 0) merged[idx] = patched;
          else merged.unshift(patched);
          set({ tasks: merged });
        } catch (e) {
          // 后端拉取失败：保留列表里的轻量记录，详情页会显式展示「详情不可用」而非编造内容
          console.warn('[TaskDetail] 任务详情加载失败', taskId, e);
        } finally {
          set((state) => ({ homeUIState: { ...state.homeUIState, restoringTaskId: null } }));
        }
      },
    }),
    {
      // 固定名称，不带版本号，通过 version + migrate 做升级，避免每次迭代清空数据
      name: 'policy-calibration-store',
      version: 1,
      migrate: (persistedState: unknown, _fromVersion: number): AppState => {
        // 数据迁移：保留持久化的数据（tasks、chatSessions、settings 等）
        const old = persistedState as Partial<AppState>;
        const current = useAppStore.getState();
        return {
          ...current,
          ...old,
          settings: normalizeSettings(old?.settings || current.settings),
          sidebarCollapsed: old?.sidebarCollapsed ?? current.sidebarCollapsed,
          tasks: old?.tasks || current.tasks,
          chatSessions: old?.chatSessions || current.chatSessions,
          activeChatSessionId: old?.activeChatSessionId ?? current.activeChatSessionId,
          activeTaskId: old?.activeTaskId ?? current.activeTaskId,
        };
      },
      partialize: (state) => ({
        settings: state.settings,
        sidebarCollapsed: state.sidebarCollapsed,
        isAuthenticated: state.isAuthenticated,
        currentUser: state.currentUser,
        // homeUIState 只持久化轻量字段，不持久化大型 result 避免 localStorage 超配额
        homeUIState: {
          activeModule: state.homeUIState.activeModule,
          selectedScene: state.homeUIState.selectedScene,
          showResult: false,
          result: null,
          chainResult: null,  // chainResult 不持久化，通过 task.chainData 恢复
          lastGeneratedContent: '',
          chatMessages: [],
          restoringTaskId: null,   // 加载态不持久化
          viewingTask: null,       // 查看任务元信息每次由 restoreTaskResult 重建
        },
        // tasks 持久化：policy 的 result 体积大不持久化，chain/material 的数据需要持久化
        tasks: state.tasks.map((t) => ({
          ...t,
          result: undefined,       // policy 分析结果大，不持久化
          // chainData 需要持久化以支持历史恢复，但限制体积
          chainData: t.chainData
            ? JSON.parse(JSON.stringify(t.chainData, (_k, v) => {
                // 截断超长字符串字段
                if (typeof v === 'string' && v.length > 5000) return v.slice(0, 5000) + '…';
                return v;
              }))
            : undefined,
          // material 的 content 限制最大 20000 字符，messages 限制最近 20 条
          content: t.content ? t.content.slice(0, 20000) : undefined,
          messages: t.messages ? t.messages.slice(-20) : undefined,
        })),
        // chatSessions 持久化
        chatSessions: state.chatSessions,
        activeChatSessionId: state.activeChatSessionId,
        activeTaskId: state.activeTaskId,
      }) as unknown as AppState,
      merge: (persisted: unknown, current: AppState): AppState => {
        const p = persisted as Partial<AppState>;
        return {
          ...current,
          ...p,
          settings: normalizeSettings({ ...current.settings, ...(p.settings || {}) }),
          homeUIState: {
            ...current.homeUIState,
            ...(p.homeUIState || {}),
          },
        };
      },
    }
  )
);
