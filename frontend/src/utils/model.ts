import type { ModelConfig } from '../types';

/** 判断模型是否为本地部署（基于实际 endpoint，非硬编码 provider） */
export function isLocalModel(m?: ModelConfig): boolean {
  if (!m?.apiEndpoint) return false;
  return m.apiEndpoint.includes('localhost') || m.apiEndpoint.includes('127.0.0.1');
}

/**
 * 判断模型是否可用，与后端 utils/modelConfig.ts 口径一致：
 * 端点 + 模型 ID 必填；云端需 API Key，本地端点可免 Key。
 * 这样「写死模型名但无端点」「占位端点」都不会被误判为可用。
 */
export function isModelReady(m?: ModelConfig): boolean {
  if (!m) return false;
  if (!m.apiEndpoint?.trim() || !m.model?.trim()) return false;
  if (isLocalModel(m)) return true;
  return !!m.apiKey?.trim();
}


/** 已接入且真实可用的模型（去重后的索引保持与 settings.models 一致） */
export function usableModels(settings: {
  models: import('../types').ModelConfig[];
  enabledModelIndices?: number[];
}): Array<{ model: import('../types').ModelConfig; index: number }> {
  const enabled = settings.enabledModelIndices;
  return (settings.models || [])
    .map((model, index) => ({ model, index }))
    .filter(({ model, index }) =>
      isModelReady(model) && (!enabled || enabled.length === 0 || enabled.includes(index)));
}

/** 当前实际用于分析与显示的模型：active 失效时自动回退首个可用模型 */
export function activeUsableModel(settings: {
  models: import('../types').ModelConfig[];
  activeModelIndex: number;
  enabledModelIndices?: number[];
}): import('../types').ModelConfig | undefined {
  const usable = usableModels(settings);
  if (usable.length === 0) return undefined;
  const hit = usable.find(({ index }) => index === settings.activeModelIndex);
  return (hit || usable[0]).model;
}

/** 判断是否为历史默认预置的「未接入空壳」，用于一次性清理旧的 localStorage */
export function isLegacyPresetPlaceholder(m: import('../types').ModelConfig): boolean {
  const names = new Set([
    'DeepSeek', '通义千问 Qwen', 'MiniMax', 'Kimi（月之暗面）',
    'Ollama（本地）', 'oMLX（本地）', 'LM Studio（本地）', '自定义（OpenAI 兼容）',
  ]);
  return !isModelReady(m) && !m.apiKey && names.has(m.name);
}
