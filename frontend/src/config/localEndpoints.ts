/**
 * 本地模型与后端服务的默认端点（单一常量源）。
 * 这些是桌面应用的本地预设地址，用户可在「设置 → 模型配置」中覆盖；
 * 不属于写死的内网/生产域名。
 */
// 不反向依赖 types，避免模块循环；此处只约束本地 provider 字面量
export type LocalProvider = 'ollama' | 'mlx' | 'llmstudio';

const OLLAMA_BASE = 'http://localhost:11434'; // reality-allow: 本地桌面应用默认端点，可在设置覆盖
const MLX_BASE = 'http://localhost:8000';     // reality-allow: 本地桌面应用默认端点，可在设置覆盖
const LMSTUDIO_BASE = 'http://localhost:1234'; // reality-allow: 本地桌面应用默认端点，可在设置覆盖

export const LOCAL_ENDPOINTS = {
  ollama: { base: OLLAMA_BASE, tags: `${OLLAMA_BASE}/api/tags`, chatCompletions: `${OLLAMA_BASE}/v1/chat/completions` },
  mlx: { base: MLX_BASE, models: `${MLX_BASE}/v1/models`, chatCompletions: `${MLX_BASE}/v1/chat/completions` },
  llmstudio: { base: LMSTUDIO_BASE, models: `${LMSTUDIO_BASE}/v1/models`, chatCompletions: `${LMSTUDIO_BASE}/v1/chat/completions` },
} as const;

/** 本地 provider 判定：单一来源，避免各处硬编码 provider 列表 */
export function isLocalProvider(p: LocalProvider | string): boolean {
  return p === 'ollama' || p === 'mlx' || p === 'llmstudio';
}

/**
 * 本地模型默认配置（供 DEFAULT_MODELS 与设置弹窗共用）
 * model 留空：真实模型 id 必须通过「检测本地模型」探测后填入，
 * 不写死 qwen2.5:7b / local-model 等名字冒充可用模型。
 */
export const LOCAL_MODEL_DEFAULTS: Record<LocalProvider, { name: string; model: string; apiEndpoint: string }> = {
  ollama: { name: 'Ollama（本地）', model: '', apiEndpoint: LOCAL_ENDPOINTS.ollama.chatCompletions },
  mlx: { name: 'oMLX（本地）', model: '', apiEndpoint: LOCAL_ENDPOINTS.mlx.chatCompletions },
  llmstudio: { name: 'LM Studio（本地）', model: '', apiEndpoint: LOCAL_ENDPOINTS.llmstudio.chatCompletions },
};
