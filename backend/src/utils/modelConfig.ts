/**
 * 模型配置口径单一来源：
 * 本地端点（localhost / 127.0.0.1）无需 apiKey 即可调用；云端必须提供 apiKey。
 * 前端设置页、chat、analyze、fund、test-connection 全项目共用此判定，避免各处口径分裂。
 */
export interface LLMConfigLike {
  apiKey?: string;
  apiEndpoint?: string;
  model?: string;
}

export function isLocalEndpoint(apiEndpoint?: string): boolean {
  if (!apiEndpoint) return false;
  try {
    const host = new URL(apiEndpoint).hostname;
    return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
  } catch {
    return /localhost|127\.0\.0\.1/.test(apiEndpoint);
  }
}

/** 配置是否可用于真实调用：端点 + 模型必填；Key 仅云端强制 */
export function isModelUsable(cfg: LLMConfigLike): boolean {
  if (!cfg?.apiEndpoint || !cfg?.model) return false;
  if (isLocalEndpoint(cfg.apiEndpoint)) return true;
  return !!cfg.apiKey && cfg.apiKey.trim().length > 0;
}

/** 从请求参数构造 LLMConfig（不可用返回 null），并把本地模型空 Key 规范成一个占位值 */
export function buildLLMConfig(params: Record<string, unknown>): { apiKey: string; apiEndpoint: string; model: string } | null {
  const apiKey = (params.apiKey as string) || '';
  const apiEndpoint = (params.apiEndpoint as string) || '';
  const model = (params.model as string) || '';
  const cfg = { apiKey, apiEndpoint, model };
  if (!isModelUsable(cfg)) return null;
  return { apiKey: apiKey || (isLocalEndpoint(apiEndpoint) ? 'local' : ''), apiEndpoint, model };
}
