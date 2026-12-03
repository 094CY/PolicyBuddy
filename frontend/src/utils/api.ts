/* ── API 地址自动探测 ──
 * 1. 优先使用环境变量 VITE_API_URL（前后端分域部署时配置）
 * 2. 其余场景统一走后端监听端口 PORT（默认 3001）
 * 后端默认监听 3001，浏览器直连；可用 VITE_API_URL 覆盖
 */
const DEFAULT_API_BASE = 'http://127.0.0.1:3001/api'; // reality-allow: 本地浏览器应用默认后端地址，可由 VITE_API_URL 覆盖
let _apiBase: string | null = null;
let _apiBaseTried: string | null = null;
/** 当前会话令牌（登录成功后设置，全局注入 Authorization 头；刷新后从本机存储恢复） */
const AUTH_TOKEN_KEY = 'pb_auth_token';
let _currentUserId: string | null = typeof localStorage !== 'undefined' ? localStorage.getItem(AUTH_TOKEN_KEY) : null;

async function detectApiBase(): Promise<string> {
  if (_apiBase) return _apiBase;
  const envUrl = import.meta.env.VITE_API_URL as string | undefined;
  if (envUrl) {
    _apiBase = envUrl;
    return _apiBase;
  }
  // 开发环境由 vite 代理转发；生产/浏览器模式直连后端监听端口
  if (import.meta.env.DEV) {
    _apiBase = DEFAULT_API_BASE;
    return _apiBase;
  }
  const res = await fetch(`${DEFAULT_API_BASE}/health`, { method: 'GET', signal: AbortSignal.timeout(800) }).catch(() => null);
  if (res && res.ok) {
    _apiBase = DEFAULT_API_BASE;
  } else {
    console.warn('[API] 后端健康检查未通过，仍使用默认地址', DEFAULT_API_BASE);
    _apiBase = DEFAULT_API_BASE;
  }
  return _apiBase;
}

export function getApiBase(): string {
  if (_apiBase) return _apiBase;
  const envUrl = import.meta.env.VITE_API_URL as string | undefined;
  if (envUrl) return envUrl;
  return DEFAULT_API_BASE;
}

/** 暴露认证头给必须直连 fetch（FormData/SSE）的接口复用，严格鉴权模式下不会漏发 */
export function getAuthHeaders(): Record<string, string> {
  return _currentUserId ? { Authorization: `Bearer ${_currentUserId}` } : {};
}

async function fetchJson<T>(path: string, options?: RequestInit): Promise<T> {
  // 首次请求时异步探测，后续复用
  if (!_apiBase && !_apiBaseTried) {
    _apiBaseTried = 'detecting';
    await detectApiBase();
  }
  const base = getApiBase();
  const isFormData = options?.body instanceof FormData;
  const defaultHeaders: Record<string, string> = isFormData ? {} : { 'Content-Type': 'application/json' };
  const res = await fetch(`${base}${path}`, {
    ...options,
    headers: {
      ...defaultHeaders,
      ...getAuthHeaders(),
      ...(options?.headers as Record<string, string> || {}),
    },
  });
  if (!res.ok) {
    // 保留服务端结构化错误体（如技能重名 409 的 existingId/parsed），否则回退纯文本
    const errText = await res.text();
    let message = errText || `HTTP ${res.status}`;
    try {
      const parsed = JSON.parse(errText) as { error?: string; message?: string };
      if (parsed?.error || parsed?.message) message = parsed.error || parsed.message || message;
    } catch { /* 非 JSON 错误体，保留原文 */ }
    const error = new Error(message) as Error & { status?: number; body?: unknown };
    error.status = res.status;
    try { error.body = JSON.parse(errText); } catch { /* 非 JSON */ }
    throw error;
  }
  return res.json();
}

export function setCurrentUserId(id: string | null): void {
  _currentUserId = id;
  try {
    if (id) localStorage.setItem(AUTH_TOKEN_KEY, id);
    else localStorage.removeItem(AUTH_TOKEN_KEY);
  } catch { /* 本机存储不可用时仍保留内存态 */ }
}

/** 需要 Authorization 的下载统一走 fetch + blob，避免 <a href> 被严格鉴权拦截 */
async function downloadWithAuth(path: string, filename: string): Promise<void> {
  await detectApiBase();
  const res = await fetch(`${getApiBase()}${path}`, { headers: getAuthHeaders() });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: `HTTP ${res.status}` })) as { error?: string };
    throw new Error(err.error || `下载失败：HTTP ${res.status}`);
  }
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export const api = {
  // ── 本地模型探测（后端代理，避免浏览器直连本地端口）──
  detectLocalModels: () => fetchJson<{
    frameworks: Array<{ provider: string; label: string; endpoint: string; models: Array<{ id: string; name: string }> }>;
    errors: Array<{ label: string; endpoint: string; error: string }>;
  }>('/models/detect-local'),

  // ── 认证 ──
  login: (name: string, password: string) =>
    fetchJson<{ id: string; token: string; name: string; role: string; department: string; lastLogin: string; status: string; mustChangePassword?: boolean }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ name, password }),
    }),
  logout: (userId: string, userName: string) =>
    fetchJson<{ success: boolean }>('/auth/logout', {
      method: 'POST',
      body: JSON.stringify({ userId, userName }),
    }),
  getMe: () =>
    fetchJson<{ id: string; name: string; role: string; department: string; lastLogin: string; status: string; mustChangePassword?: boolean }>('/auth/me'),
  changePassword: (body: { userId: string; oldPassword: string; newPassword: string }) =>
    fetchJson<{ success: boolean; token?: string }>(`/auth/change-password`, { method: 'POST', body: JSON.stringify(body) }),

  // ── 用户管理（真实后端 CRUD） ──
  getUsers: () => fetchJson<import('../types').AppUser[]>('/users'),
  createUser: (body: { name: string; password: string; role: import('../types').AppUser['role']; department?: string }) =>
    fetchJson<{ success: boolean; user: import('../types').AppUser }>('/users', { method: 'POST', body: JSON.stringify(body) }),
  setUserStatus: (id: string, status: 'active' | 'disabled') =>
    fetchJson<{ success: boolean; user: import('../types').AppUser }>(`/users/${id}/status`, { method: 'PUT', body: JSON.stringify({ status }) }),
  resetUserPassword: (id: string, password: string) =>
    fetchJson<{ success: boolean }>(`/users/${id}/password`, { method: 'PUT', body: JSON.stringify({ password }) }),
  deleteUser: (id: string) =>
    fetchJson<{ success: boolean }>(`/users/${id}`, { method: 'DELETE' }),

  // ── 权限与部门（服务端矩阵，真实落库） ──
  getPermissions: () => fetchJson<{
    roles: Array<{ value: string; label: string }>;
    modules: Array<{ key: string; label: string }>;
    levels: Array<{ value: string; label: string }>;
    matrix: Array<{ role: string; module: string; level: string }>;
    departments: Array<{ id: string; name: string; status: string }>;
  }>('/permissions'),
  savePermission: (role: string, module: string, level: string) =>
    fetchJson<{ success: boolean }>('/permissions', { method: 'PUT', body: JSON.stringify({ role, module, level }) }),
  createDepartment: (name: string) =>
    fetchJson<{ success: boolean; department: { id: string; name: string; status: string } }>('/permissions/departments', { method: 'POST', body: JSON.stringify({ name }) }),
  deleteDepartment: (id: string) =>
    fetchJson<{ success: boolean }>(`/permissions/departments/${id}`, { method: 'DELETE' }),
  updateUser: (id: string, body: { role?: string; department?: string; status?: string }) =>
    fetchJson<{ success: boolean; user: import('../types').AppUser }>(`/users/${id}`, { method: 'PUT', body: JSON.stringify(body) }),

  // ── 文件上传 ──
  uploadFile: (file: File, scene: string) => {
    const form = new FormData();
    form.append('file', file);
    form.append('scene', scene);
    return fetchJson<{ taskId: string; filePath?: string; absolutePath?: string }>('/upload', { method: 'POST', body: form });
  },

  // ── 分析 ──
  analyze: (taskId: string, params: Record<string, unknown>) =>
    fetchJson<{ success: boolean }>('/analyze', {
      method: 'POST',
      body: JSON.stringify({ taskId, params }),
    }),
  testConnection: (config: { apiEndpoint: string; apiKey: string; model: string }) =>
    fetchJson<{ success: boolean; reply?: string; error?: string }>('/analyze/test-connection', {
      method: 'POST',
      body: JSON.stringify(config),
    }),
  getTaskStatus: (taskId: string) =>
    fetchJson<{ status: string; progress: number; result?: unknown; error?: string }>(`/tasks/${taskId}`),
  // ── 任务管理（后端权威数据源） ──
  getTaskList: () =>
    fetchJson<Array<{ id: string; taskType: 'policy' | 'chain' | 'material'; fileName: string; scene: string; status: string; progress: number; createdBy: string; createdAt: string; error: string | null }>>('/tasks'),
  deleteTask: (taskId: string) =>
    fetchJson<{ success: boolean }>(`/tasks/${taskId}`, { method: 'DELETE' }),
  archiveTask: (task: Record<string, unknown>) =>
    fetchJson<{ success: boolean; id: string }>('/tasks/archive', { method: 'POST', body: JSON.stringify({ task }) }),
  renameTask: (taskId: string, fileName: string) =>
    fetchJson<{ success: boolean; fileName: string }>(`/tasks/${taskId}/rename`, { method: 'PATCH', body: JSON.stringify({ fileName }) }),
  retryTask: (taskId: string, params: Record<string, unknown>) =>
    fetchJson<{ success: boolean; taskId: string }>(`/tasks/${taskId}/retry`, { method: 'POST', body: JSON.stringify({ params }) }),
  /** 拉取任务记录完整详情（result / extraData），点击侧边栏历史记录时按需加载 */
  getTaskDetail: (taskId: string) =>
    fetchJson<{ id: string; taskType: string; fileName: string; scene: string; status: string; result: unknown | null; extraData: { chainData?: unknown; content?: string; messages?: Array<{ id: string; role: 'user' | 'assistant'; content: string; timestamp: string }> } | null; createdAt: string }>(`/tasks/${taskId}/detail`),

  // ── 政策文件 ──
  getPolicyDocs: () => fetchJson<unknown[]>('/policies'),
  createPolicyDoc: (doc: unknown) => fetchJson('/policies', { method: 'POST', body: JSON.stringify(doc) }),
  deletePolicyDoc: (id: string) => fetchJson(`/policies/${id}`, { method: 'DELETE' }),
  deleteKnowledge: (id: string) => fetchJson(`/knowledge/${id}`, { method: 'DELETE' }),
  deleteWorkData: (id: string) => fetchJson(`/workdata/${id}`, { method: 'DELETE' }),

  // ── 地方知识 ──
  getLocalKnowledge: () => fetchJson<unknown[]>('/knowledge'),
  createKnowledge: (item: unknown) => fetchJson<{ id: string }>('/knowledge', { method: 'POST', body: JSON.stringify(item) }),
  /** 上传文件的受保护预览：带令牌读取为 blob URL，组件卸载时自行 revoke */
  getUploadBlobUrl: async (filePath: string): Promise<string> => {
    await detectApiBase();
    const name = filePath.replace(/\\/g, '/').split('/').pop() || filePath;
    const base = getApiBase().replace(/\/api$/, '');
    const res = await fetch(`${base}/uploads/${encodeURIComponent(name)}`, { headers: getAuthHeaders() });
    if (!res.ok) throw new Error(`文件读取失败：HTTP ${res.status}`);
    return URL.createObjectURL(await res.blob());
  },
  parseKnowledgeFile: (filePath: string, knowledgeId?: string) => fetchJson<{ content: string; wordCount?: number; title?: string }>('/knowledge/parse-file', {
    method: 'POST', body: JSON.stringify({ filePath, ...(knowledgeId ? { knowledgeId } : {}) }),
  }),
  parsePolicyFile: (filePath: string, policyId?: string) => fetchJson<{ content: string; wordCount?: number; title?: string }>('/knowledge/parse-policy-file', {
    method: 'POST', body: JSON.stringify({ filePath, ...(policyId ? { policyId } : {}) }),
  }),
  parseWebUrl: (url: string) => fetchJson<{ title: string; content: string }>('/knowledge/parse-url', {
    method: 'POST', body: JSON.stringify({ url }),
  }),

  // ── 工作数据 ──
  getWorkData: () => fetchJson<unknown[]>('/workdata'),
  createWorkData: (item: unknown) => fetchJson('/workdata', { method: 'POST', body: JSON.stringify(item) }),

  // ── 材料模板 ──
  getTemplates: () => fetchJson<unknown[]>('/materials/templates'),
  createTemplate: (t: unknown) => fetchJson('/materials/templates', { method: 'POST', body: JSON.stringify(t) }),
  deleteTemplate: (id: string) => fetchJson(`/materials/templates/${id}`, { method: 'DELETE' }),
  generateMaterial: (templateId: string, inputs: Record<string, string>, config: { apiKey: string; apiEndpoint: string; model: string }) =>
    fetchJson<{ content: string }>('/materials/generate', {
      method: 'POST',
      body: JSON.stringify({ templateId, inputs, ...config }),
    }),

  // ── 科室模板 ──
  getDeptTemplates: () => fetchJson<unknown[]>('/knowledge/dept-templates'),
  createDeptTemplate: (item: unknown) => fetchJson('/knowledge/dept-templates', { method: 'POST', body: JSON.stringify(item) }),
  deleteDeptTemplate: (id: string) => fetchJson(`/knowledge/dept-templates/${id}`, { method: 'DELETE' }),

  // ── 行业标准 ──
  getIndustryStds: () => fetchJson<unknown[]>('/knowledge/industry-standards'),
  createIndustryStd: (item: unknown) => fetchJson('/knowledge/industry-standards', { method: 'POST', body: JSON.stringify(item) }),
  deleteIndustryStd: (id: string) => fetchJson(`/knowledge/industry-standards/${id}`, { method: 'DELETE' }),

  // ── 文件规范 ──
  getDocFormats: () => fetchJson<unknown[]>('/knowledge/doc-formats'),
  createDocFormat: (item: unknown) => fetchJson('/knowledge/doc-formats', { method: 'POST', body: JSON.stringify(item) }),
  deleteDocFormat: (id: string) => fetchJson(`/knowledge/doc-formats/${id}`, { method: 'DELETE' }),

  // ── 对话 ──
  chat: (body: {
    messages: Array<{ role: string; content: string }>;
    apiKey: string;
    apiEndpoint: string;
    model: string;
    userId?: string;
    kbRefs?: Array<{ id: string; type: string }>;
    policyDocs?: unknown[];
    localKnowledges?: unknown[];
    workDatas?: unknown[];
      skillId?: string;
  }) =>
    fetchJson<{ content: string }>('/chat', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  // ── 会话管理 ──
  getChatSessions: (userId: string) =>
    fetchJson<Array<{ id: string; userId: string; title: string; messages: unknown[]; createdAt: string; updatedAt: string }>>(`/chat/sessions?userId=${encodeURIComponent(userId)}`),
  getChatSession: (id: string) =>
    fetchJson<{ id: string; userId: string; title: string; messages: unknown[]; createdAt: string; updatedAt: string }>(`/chat/sessions/${id}`),
  createChatSession: (body: { userId: string; title: string; messages: unknown[] }) =>
    fetchJson<{ id: string }>('/chat/sessions', { method: 'POST', body: JSON.stringify(body) }),
  updateChatSession: (id: string, body: { title?: string; messages?: unknown[] }) =>
    fetchJson<{ success: boolean }>(`/chat/sessions/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  deleteChatSession: (id: string) =>
    fetchJson<{ success: boolean }>(`/chat/sessions/${id}`, { method: 'DELETE' }),

  // ── 技能管理 ──
  getSkills: () => fetchJson<import('../types').Skill[]>('/skills'),
  getSkill: (id: string) => fetchJson<import('../types').Skill>(`/skills/${id}`),
  createSkill: (body: Partial<import('../types').Skill>) =>
    fetchJson<{ id: string; success: boolean }>('/skills', { method: 'POST', body: JSON.stringify(body) }),
  importSkillMd: (content: string, fileName?: string) =>
    fetchJson<{ id: string; success: boolean; name: string } | { conflict: true; error: string; existingId: string; parsed?: Partial<import('../types').Skill> }>(
      '/skills/import-md', { method: 'POST', body: JSON.stringify({ content, fileName }) }
    ),
  overwriteSkillMd: (content: string, existingId: string) =>
    fetchJson<{ id: string; success: boolean; name: string }>('/skills/import-md/overwrite', { method: 'POST', body: JSON.stringify({ content, existingId }) }),
  toggleSkill: (id: string, active: boolean) =>
    fetchJson<{ success: boolean }>(`/skills/${id}/active`, { method: 'PATCH', body: JSON.stringify({ active }) }),
  deleteSkill: (id: string) =>
    fetchJson<{ success: boolean }>(`/skills/${id}`, { method: 'DELETE' }),
  exportSkillMdUrl: (id: string) => `${getApiBase()}/skills/${id}/export`,
  downloadSkillMd: (id: string, name: string) => downloadWithAuth(`/skills/${id}/export`, `${name}.skill.md`),
  downloadReport: (taskId: string, name: string) => downloadWithAuth(`/analyze/${taskId}/export-report`, name),
  updateSkill: (id: string, body: Partial<import('../types').Skill>) =>
    fetchJson<{ success: boolean }>(`/skills/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  getSkillScenes: (id: string) => fetchJson<string[]>(`/skills/${id}/scenes`),
  bindSkillScene: (id: string, sceneType: string) =>
    fetchJson<{ success: boolean }>(`/skills/${id}/scene`, { method: 'POST', body: JSON.stringify({ sceneType }) }),
  unbindSkillScene: (id: string, sceneType: string) =>
    fetchJson<{ success: boolean }>(`/skills/${id}/scene/${sceneType}`, { method: 'DELETE' }),


  // ── 资金台账 ──
  getFundRecords: () => fetchJson<unknown[]>('/fund'),
  getFundStats: () => fetchJson<{ total: number; used: number; balance: number; usageRate: number; violations: number; partial: number; compliant: number; total_count: number; compliance_rate: number }>('/fund/stats'),
  createFundRecord: (data: Record<string, unknown>) => fetchJson<{ id: string; success: boolean }>('/fund', { method: 'POST', body: JSON.stringify(data) }),
  updateFundRecord: (id: string, data: Record<string, unknown>) => fetchJson<{ success: boolean }>(`/fund/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteFundRecord: (id: string) => fetchJson<{ success: boolean }>(`/fund/${id}`, { method: 'DELETE' }),
  checkFundCompliance: (id: string, params: Record<string, unknown>) => fetchJson<{ success: boolean; result: unknown }>(`/fund/${id}/check`, { method: 'POST', body: JSON.stringify({ params }) }),

  // ── 操作日志（服务端审计表，独立端点）──
  /** 导出操作日志（服务端生成 UTF-8 BOM 中文 CSV，前端指定中文文件名） */
  exportAuditLogs: async () => {
    await detectApiBase();
    const res = await fetch(`${getApiBase()}/audit-logs/export`, { headers: getAuthHeaders() });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
      throw new Error((err as { error: string }).error || `HTTP ${res.status}`);
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `操作日志-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  },

  getAuditLogs: (params?: { action?: string; userId?: string; limit?: number }) => {
    const qs = new URLSearchParams();
    if (params?.action) qs.set('action', params.action);
    if (params?.userId) qs.set('userId', params.userId);
    if (params?.limit) qs.set('limit', String(params.limit));
    return fetchJson<Array<{ id: string; userId: string | null; userName: string | null; action: string; detail: string; time: string; ip: string | null; device: string | null }>>(`/audit-logs?${qs.toString()}`);
  },
  // 批量重置任务状态（重新排队分析）
  batchQueueTasks: (taskIds: string[], scene?: string) =>
    fetchJson<{ success: boolean; queued: number; taskIds: string[] }>('/analyze/batch', { method: 'POST', body: JSON.stringify({ taskIds, scene }) }),
  // 导出 HTML 报告（返回 URL，前端 window.open 触发下载）
  getReportExportUrl: (taskId: string) => `${getApiBase()}/analyze/${taskId}/export-report`,
  // 从分析任务提取资金台账信息
  extractFundFromTask: (taskId: string) =>
    fetchJson<{ taskId: string; fileName: string; extractedCount: number; records: Array<{ source: string; purpose: string; amount: string }>; hint: string }>(`/fund/extract-from-task/${taskId}`, { method: 'POST' }),
  // FTS5 全文检索
  searchKnowledge: (q: string, topK?: number, type?: string, scope?: string) => {
    const qs = new URLSearchParams({ q, ...(topK ? { topK: String(topK) } : {}), ...(type ? { type } : {}), ...(scope ? { scope } : {}) }).toString();
    return fetchJson<{ results: Array<{ source_type: string; source_id: string; title: string; snippet: string; rank: number }>; total: number; query: string; fallback?: string }>(`/knowledge/search?${qs}`);
  },

  // ── 政策链：深度追问某条偏差 ──
  chainDrilldown: (body: {
    gap: import('../types').ChainGap;
    levelNames: string[];
    params: Record<string, unknown>;
    question?: string;
  }) =>
    fetchJson<{ success: boolean; analysis: string }>('/analyze/chain-drilldown', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  // ── 政策链：生成正式报告 ──
  chainReport: (body: {
    result: import('../types').PolicyChainResult;
    levelNames: string[];
    params: Record<string, unknown>;
  }) =>
    fetchJson<{ success: boolean; report: string }>('/analyze/chain-report', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  // ── 政策链分析（直接上传文件） ──
  analyzeChainFiles: async (
    files: File[],
    levelNames: string[],
    params: Record<string, unknown>,
    chainType?: string
  ): Promise<{ success: boolean; result: unknown }> => {
    await detectApiBase();
    const base = getApiBase();
    const form = new FormData();
    for (const f of files) form.append('files', f);
    form.append('levelNames', JSON.stringify(levelNames));
    form.append('params', JSON.stringify(params));
    if (chainType) form.append('chainType', chainType);
    const res = await fetch(`${base}/analyze/chain-files`, { method: 'POST', headers: getAuthHeaders(), body: form });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
      throw new Error((err as { error: string }).error || `HTTP ${res.status}`);
    }
    return res.json();
  },

  // ── 对话流式接口（SSE） ──
  chatStream: async (
    body: {
      messages: Array<{ role: string; content: string }>;
      apiKey: string;
      apiEndpoint: string;
      model: string;
      userId?: string;
      kbRefs?: Array<{ id: string; type: string }>;
      policyDocs?: unknown[];
      localKnowledges?: unknown[];
      workDatas?: unknown[];
          skillId?: string;
    },
    onEvent: (event: { type: string; content?: string; hasResult?: boolean }) => void
  ) => {
    await detectApiBase();
    const base = getApiBase();
    const res = await fetch(`${base}/chat/stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify(body),
    });
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split('\n');
      buf = lines.pop() || '';
      for (const line of lines) {
        const trimmed = line.replace(/^data:\s*/, '').trim();
        if (!trimmed || trimmed === '[DONE]') continue;
        if (trimmed.startsWith('[ERROR]')) throw new Error(trimmed.slice(8));
        try {
          const j = JSON.parse(trimmed) as { type?: string; content?: string; error?: string };
          if (j.type === 'error' || j.error) throw new Error(j.content || j.error || '对话生成失败');
          onEvent(j as { type: string; content?: string; hasResult?: boolean });
        } catch { /* skip */ }
      }
    }
  },

  // ── 材料生成（SSE 流式） ──
  generateMaterialStream: async (
    payload: {
      templateId?: string;
      inputs?: Record<string, string>;
      prompt?: string;
      templateType?: string;
      apiKey: string;
      apiEndpoint: string;
      model: string;
      knowledgeContext?: string;
      referenceContent?: string;
      referenceFileContent?: string;
      conversationHistory?: Array<{ role: string; content: string }>;
      auxSkillId?: string;
      kbRefs?: Array<{ id: string; type: string; title: string }>;
      policyDocs?: unknown[];
      localKnowledges?: unknown[];
      workDatas?: unknown[];
      role?: string;
      region?: string;
      domain?: string;
    },
    onChunk: (text: string) => void
  ) => {
    await detectApiBase();
    const base = getApiBase();
    const res = await fetch(`${base}/materials/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify({ ...payload, stream: true }),
    });
    if (!res.ok || !res.body) {
      // 透传服务端错误体，避免用户只看到「HTTP 400」或空消息
      const errText = await res.text().catch(() => '');
      let message = errText || `HTTP ${res.status}`;
      try { const p = JSON.parse(errText) as { error?: string }; if (p?.error) message = p.error; } catch { /* 非 JSON */ }
      throw new Error(message);
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split('\n');
      buf = lines.pop() || '';
      for (const line of lines) {
        const trimmed = line.replace(/^data:\s*/, '').trim();
        if (!trimmed || trimmed === '[DONE]') continue;
        if (trimmed.startsWith('[ERROR]')) { const m = trimmed.slice(8).trim(); throw new Error(m || '材料生成失败（服务端未返回原因）'); }
        try {
          const j = JSON.parse(trimmed) as { content?: string; error?: string };
          if (j.error) throw new Error(j.error);
          if (j.content) onChunk(j.content);
        } catch (e) {
          if (e instanceof Error && e.message && e.message !== trimmed) throw e;
          // 非本层抛出的解析失败跳过畸形帧
        }
      }
    }
  },

  // ── Word 导出 ──
  exportWord: async (title: string, content: string, docType?: string) => {
    await detectApiBase();
    const base = getApiBase();
    const res = await fetch(`${base}/materials/export-word`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify({ title, content, docType }),
    });
    if (!res.ok) throw new Error(`导出失败: HTTP ${res.status}`);
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${title || '公文'}_${new Date().toISOString().slice(0, 10)}.docx`;
    a.click();
    URL.revokeObjectURL(url);
  },

};
