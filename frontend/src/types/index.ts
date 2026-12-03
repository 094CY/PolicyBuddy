export interface AnalysisTask {
  id: string;
  /** 任务类型：policy=政策校准 material=材料撰写 chain=政策链 */
  taskType?: 'policy' | 'material' | 'chain';
  fileName: string;
  scene: string;
  filePath?: string;
  status: 'idle' | 'uploading' | 'analyzing' | 'completed' | 'error';
  progress: number;
  result?: AnalysisResult;
  /** 材料撰写的文本结果 */
  content?: string;
  /** 政策链分析结果 */
  chainData?: Record<string, unknown>;
  /** 材料撰写的对话记录 */
  messages?: Array<{ id: string; role: 'user' | 'assistant'; content: string; timestamp: string }>;
  error?: string;
  createdAt: string;
  /** 创建人姓名 */
  createdBy?: string;
}

export interface AnalysisResult {
  // 场景A/C/D/E（合规分析）
  riskLevel?: 'high' | 'medium' | 'low';
  riskScore?: number;
  deviations?: DeviationItem[];
  suggestions?: SuggestionItem[];
  actionList?: ActionItem[];
  decisionBrief?: DecisionBrief;
  summary?: string;
  // 场景B（单文件解析）
  parseMode?: 'single';
  docElements?: DocElements;
  parseNotes?: string;
  // 原文件路径（用于打开扫描件PDF）
  absolutePath?: string;
}

export interface DocElements {
  title?: string;
  docNumber?: string;
  issuer?: string;
  date?: string;
  recipient?: string;
  policyType?: string;
  policyLevel?: string;
  domain?: string;
  targetObject?: string;
  coreObjectives?: string[];
  keyRequirements?: string[];
  fundInfo?: {
    hasFund: boolean;
    totalAmount?: string;
    fundSource?: string;
    fundUsage?: string[];
  };
  timeline?: Array<{ event: string; deadline: string }>;
  attachments?: string[];
  summary?: string;
}

export interface DeviationItem {
  id: string;
  type: '资金用途偏差' | '执行标准偏差' | '对象范围偏差' | '程序合规偏差' | '时间节点偏差' | '其他偏差';
  severity: 'critical' | 'warning' | 'info';
  location: string;
  description: string;
  policyBasis: string;
  suggestedFix: string;
}

export interface SuggestionItem {
  id: string;
  category: string;
  content: string;
  priority: number;
}

export interface ActionItem {
  id: string;
  content: string;
  responsible: string;
  deadline: string;
  status: 'pending' | 'in_progress' | 'completed';
}

export interface DecisionBrief {
  title: string;
  background: string;
  issues: string[];
  recommendations: string[];
  risks: string[];
}

export interface PolicyDoc {
  id: string;
  title: string;
  category: string;
  level: string;            // 支持自定义，不再限定枚举
  issueDate: string;
  effectiveDate: string;
  source: string;
  tags: string[];
  content?: string;
  filePath?: string;       // 上传文件的存储路径
  /** 知识库维度：public=公共 | dept=科室 | personal=个人，默认 public */
  scope?: 'public' | 'dept' | 'personal';
}

export interface LocalKnowledge {
  id: string;
  category: string;
  title: string;
  content: string;
  source: string;
  filePath?: string;       // 上传文件的存储路径
  updatedAt: string;
  /** 知识库维度：public=公共 | dept=科室 | personal=个人，默认 public */
  scope?: 'public' | 'dept' | 'personal';
}

export interface WorkData {
  id: string;
  year: number;
  category: string;
  indicator: string;
  value: number;
  unit: string;
  region: string;
  status?: 'verified' | 'unverified' | 'flagged';
  domain?: string;
  scope?: 'public' | 'dept' | 'personal';
}

export type UserRole = 'super' | 'admin' | 'operator' | 'viewer';

export interface AppUser {
  id: string;
  name: string;
  role: UserRole;
  department: string;
  /** 注意：前端不持有密码字段，API 也不返回密码 */
  lastLogin: string;
  status: 'active' | 'disabled';
  mustChangePassword?: boolean;
}

/* 知识库扩展类型 */
export type KnowledgeCategory = 'policy' | 'local' | 'workdata' | 'dept_template' | 'industry_std' | 'doc_format';

export interface DeptTemplate {
  id: string;
  dept: string;          // 科室/部门名称
  docType: string;      // 材料类型（如：工作总结、项目申报）
  template: string;      // 模板内容/格式要求
  updatedAt: string;
  scope?: 'public' | 'dept' | 'personal';
}

export interface IndustryStandard {
  id: string;
  industry: string;      // 行业领域
  standard: string;      // 标准名称
  content: string;       // 标准内容
  source: string;        // 来源
  updatedAt: string;
}

export interface DocFormat {
  id: string;
  docType: string;       // 文件类型（如：通知、报告、请示）
  format: string;        // 格式要求
  example: string;       // 示例片段
  updatedAt: string;
  scope?: 'public' | 'dept' | 'personal';
}

export interface MaterialTemplate {
  id: string;
  name: string;
  category: string;
  description: string;
  sections: MaterialSection[];
}

export interface MaterialSection {
  title: string;
  prompt: string;
  required: boolean;
}

export type AppPage = 'home' | 'skills' | 'knowledge' | 'settings' | 'admin' | 'chat' | 'chain';

/** 政策链分析结果 */
export interface ChainActionItem {
  id: string;
  content: string;
  responsible: string;
  deadline: string;
  /** 前端本地状态追踪：pending | doing | done */
  status: 'pending' | 'doing' | 'done';
}

export interface ChainGap {
  id: string;
  fromLevel: string;
  toLevel: string;
  type: string;
  description: string;
  severity: 'critical' | 'warning' | 'info';
  policyBasis?: string;
}

export interface ChainSuggestion {
  id: string;
  level: string;
  content: string;
  priority: number;
}

export interface PolicyChainResult {
  chainSummary: string;
  riskLevel: 'high' | 'medium' | 'low';
  riskScore: number;
  transmissionGaps: ChainGap[];
  alignedPoints: string[];
  suggestions: ChainSuggestion[];
  actionList: ChainActionItem[];
  /** 层级名称列表（分析时传入） */
  levelNames?: string[];
  /** 生成时间 */
  createdAt?: string;
}

export interface ChatSession {
  id: string;
  userId: string;
  title: string;
  messages: Array<{ role: string; content: string; timestamp?: string; fileName?: string }>;
  createdAt: string;
  updatedAt: string;
}

export interface Skill {
  id: string;
  name: string;
  description: string;
  category: string;
  icon: string;
  active: boolean;
  source: string; // 'builtin' | 'imported' | 'custom'
  /** 注入到 LLM 的系统提示词 */
  systemPrompt?: string;
  /** 追加在每次用户输入前的前缀 */
  promptPrefix?: string;
  /** Markdown 格式的技能说明文档 */
  mdContent?: string;
  version?: string;
  author?: string;
  sortOrder: number;
  createdAt: string;

  // ── v3 智能激活字段 ──
  /** 触发条件列表 */
  triggers?: SkillTrigger[];
  /** 优先级 0-100（越高越优先） */
  priority?: number;
  /** 适用场景标识列表（如 ['policy_A', 'material_M1']） */
  contexts?: string[];
  /** 触发关键词列表 */
  keywords?: string[];
  /** 是否自动激活 */
  autoActivate?: boolean;
}

/** 技能触发条件 */
export interface SkillTrigger {
  type: 'keyword' | 'fileType' | 'taskType' | 'regex';
  pattern: string;
  /** 匹配权重（默认 keyword=10, regex=15, taskType=20） */
  weight?: number;
}

/** 技能上下文（用于智能匹配） */
export interface SkillContext {
  page?: AppPage;
  taskType?: 'policy' | 'material' | 'chain';
  sceneId?: string;
  fileType?: string;
}

export type ModelProvider = 'deepseek' | 'minimax' | 'kimi' | 'qwen' | 'ollama' | 'mlx' | 'llmstudio' | 'custom';

export interface ModelConfig {
  id?: string;
  provider: ModelProvider;
  name: string;
  apiKey: string;
  apiEndpoint: string;
  model: string;
}

export interface AppSettings {
  models: ModelConfig[];
  activeModelIndex: number;
  enabledModelIndices?: number[]; // 启用的模型索引，支持多模型
  theme: 'dark' | 'light';
  language: 'zh';
  offlineMode?: boolean; // 离线模式：所有数据不出设备
}

/**
 * 云端模型接入预设（只作为「添加模型」的模板，绝不自动写入已接入列表）。
 * 2026-11-21 按各厂商官方 API 文档核对：端点为完整请求 URL，模型 ID 为官方当前名称。
 */
export interface CloudPreset {
  provider: ModelProvider;
  brand: string;
  label: string;
  apiEndpoint: string;
  model: string;
  alternatives: string[];
  keyUrl: string;
  note: string;
}

export const CLOUD_PRESETS: CloudPreset[] = [
  {
    provider: 'deepseek', brand: 'DeepSeek', label: 'DeepSeek',
    apiEndpoint: 'https://api.deepseek.com/chat/completions',
    model: 'deepseek-flash', alternatives: ['deepseek-v4-pro'],
    keyUrl: 'https://platform.deepseek.com/api_keys',
    note: '官方 OpenAI 兼容端点，base_url 为 https://api.deepseek.com；deepseek-flash 对应 V4.1-Flash。',
  },
  {
    provider: 'kimi', brand: 'Kimi', label: 'Kimi',
    apiEndpoint: 'https://api.moonshot.cn/v1/chat/completions',
    model: 'kimi-k3.1-pro', alternatives: ['kimi-k3.1-pro-highspeed'],
    keyUrl: 'https://platform.kimi.com/console/api-keys',
    note: '官方 base_url 为 https://api.moonshot.cn/v1；kimi-k3.1-pro 为当前旗舰模型。',
  },
  {
    provider: 'qwen', brand: 'Qwen', label: '通义千问',
    apiEndpoint: 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions',
    model: 'qwen-plus', alternatives: ['qwen-max', 'qwen-turbo'],
    keyUrl: 'https://bailian.console.aliyun.com/model/settings/api-key',
    note: 'OpenAI 兼容模式；API Key 必须与 endpoint 地域一致（此处为北京地域旧域名，仍可用）。',
  },
  {
    provider: 'minimax', brand: 'MiniMax', label: 'MiniMax',
    apiEndpoint: 'https://api.minimax.io/v1/text/chatcompletion_v2',
    model: 'MiniMax-M3.1-Flash', alternatives: ['MiniMax-M3'],
    keyUrl: 'https://platform.minimax.io/user-center/basic-information/interface-key',
    note: '官方 Text Generation 端点；国内站可把域名换成 api.minimaxi.com，模型名以控制台为准。',
  },
];

/** 已接入模型列表初始为空：预设模板与真实接入严格分离，避免「没接入却显示 DeepSeek」 */
export const DEFAULT_MODELS: ModelConfig[] = [];

