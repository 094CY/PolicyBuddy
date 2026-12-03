/**
 * 共享 LLM 调用工具
 * 统一 analyze.ts 和 chat.ts 的 LLM 调用逻辑，避免重复代码
 */

export interface LLMConfig {
  apiEndpoint: string;
  apiKey: string;
  model: string;
}

/**
 * 调用 LLM（OpenAI 兼容协议）
 * @param config - 模型配置
 * @param messages - 消息列表
 * @param temperature - 温度（默认 0.7）
 * @param maxTokens - 最大 token 数（默认 4000）
 * @param timeoutMs - 超时毫秒数（默认 120000 = 2分钟）
 */
/** 仅允许本机推理服务与已登记的云端模型域名，避免请求体端点被用作 SSRF 或外带 API Key */
const EXTRA_LLM_HOSTS = (process.env.LLM_ALLOWED_HOSTS || '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
const PUBLIC_LLM_HOSTS = new Set([
  'api.deepseek.com', 'api.moonshot.cn', 'dashscope.aliyuncs.com',
  'api.minimax.io', 'api.minimaxi.com', 'api.openai.com',
  'openrouter.ai', 'api.siliconflow.cn', 'api.groq.com',
]);

export function assertEndpointAllowed(apiEndpoint: string): void {
  let u: URL;
  try { u = new URL(apiEndpoint); } catch { throw new Error('模型端点格式无效'); }
  if (!['http:', 'https:'].includes(u.protocol)) throw new Error('模型端点仅支持 http/https');
  if (u.username || u.password) throw new Error('模型端点不允许包含凭据');
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  const isLocal = host === 'localhost' || host === '127.0.0.1' || host === '::1';
  if (isLocal) {
    if (u.protocol !== 'http:') throw new Error('本地推理服务请使用 http 协议');
    return;
  }
  if (u.protocol !== 'https:') throw new Error('云端模型端点必须使用 https');
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':')) {
    throw new Error('云端模型端点不允许使用 IP 地址');
  }
  const allowed = [...PUBLIC_LLM_HOSTS, ...EXTRA_LLM_HOSTS].some((h) => host === h || host.endsWith(`.${h}`));
  if (!allowed) throw new Error(`模型端点域名不在允许列表：${host}（自建服务可配置 LLM_ALLOWED_HOSTS）`);
}

/** 本地推理服务（含 oMLX / LM Studio）不需要 Authorization 头 */
export function isLocalEndpoint(apiEndpoint: string): boolean {
  try {
    const host = new URL(apiEndpoint).hostname;
    return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
  } catch { return false; }
}

/** 端点既可以是 base_url 也可以是官方完整请求 URL，避免重复拼接 */
export function resolveChatUrl(endpoint: string): string {
  const e = endpoint.replace(/\/+$/, '');
  if (e.endsWith('/chat/completions') || e.endsWith('/text/chatcompletion_v2')) return e;
  return `${e}/chat/completions`;
}

/** 判断是否为 Ollama 端点（11434 端口或 /v1 兼容路径） */
export function isOllamaEndpoint(apiEndpoint: string): boolean {
  try {
    const u = new URL(apiEndpoint);
    return u.port === '11434' || /ollama/i.test(u.hostname);
  } catch { return false; }
}

/**
 * 从推理型模型的响应里提取「真正答案」：
 * 部分本地模型（qwen3.x / gemma4）在 /v1 兼容层把答案放 reasoning、content 为空。
 * 优先 content；为空时取 reasoning 中最后一个非空段落作为答案，并标注来源，
 * 不把整段思维链冒充最终结论。
 */
function extractMessageContent(msg: { content?: string; reasoning?: string }): string {
  if (msg.content && msg.content.trim()) return msg.content;
  const reasoning = (msg.reasoning || '').trim();
  if (!reasoning) return '';
  const lines = reasoning.split('\n').map((l) => l.trim()).filter(Boolean);
  // 取最后一段有意义的内容（通常是最终答案），最多保留 800 字
  const tail = lines.slice(-3).join('\n');
  return tail.slice(0, 800);
}

export async function callLLM(
  config: LLMConfig,
  messages: Array<{ role: string; content: string }>,
  temperature = 0.7,
  maxTokens = 4000,
  timeoutMs = 180_000
): Promise<string> {
  assertEndpointAllowed(config.apiEndpoint);
  const endpoint = config.apiEndpoint.replace(/\/+$/, '');
  const ollama = isOllamaEndpoint(endpoint);

  // Ollama 推理型模型走原生 /api/chat + think:false 才能拿到正文；
  // OpenAI 兼容层 /v1/chat/completions 会把答案塞进 reasoning 而 content 为空。
  if (ollama) {
    const base = endpoint.replace(/\/v1(\/chat\/completions)?$/, '').replace(/\/api\/chat$/, '');
    const url = `${base}/api/chat`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: config.model,
        messages,
        stream: false,
        think: false,
        options: { temperature, num_predict: maxTokens },
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Ollama API error ${res.status}: ${errText}`);
    }
    const json = (await res.json()) as { message?: { content?: string; thinking?: string } };
    const content = json.message?.content || '';
    if (content.trim()) return content;
    // 极少数实现仍返回 thinking，回退提取
    return extractMessageContent({ content: '', reasoning: json.message?.thinking });
  }

  const url = resolveChatUrl(endpoint);
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(config.apiKey && config.apiKey !== 'local' && !isLocalEndpoint(endpoint)
        ? { Authorization: `Bearer ${config.apiKey}` } : {}),
    },
    body: JSON.stringify({
      model: config.model,
      messages,
      temperature,
      max_tokens: maxTokens,
      // 本地 Qwen3 兼容层默认把思维链写进 content；关闭思考后正文才是最终答案。
      ...(isLocalEndpoint(endpoint) ? { chat_template_kwargs: { enable_thinking: false } } : {}),
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`LLM API error ${res.status}: ${errText}`);
  }

  const json = (await res.json()) as { choices: { message: { content?: string; reasoning?: string } }[] };
  return extractMessageContent(json.choices?.[0]?.message || {});
}

/**
 * 统一的 LLM 请求描述：非流式与 SSE 流式共用同一套端点/推理模型兼容逻辑。
 * Ollama 端点用原生 /api/chat + think:false（否则推理型模型 content 恒为空）。
 */
export function buildLLMRequest(
  config: LLMConfig,
  messages: Array<{ role: string; content: string }>,
  options: { temperature?: number; maxTokens?: number; stream?: boolean } = {}
): { url: string; headers: Record<string, string>; body: Record<string, unknown>; ollama: boolean } {
  const { temperature = 0.7, maxTokens = 4000, stream = false } = options;
  assertEndpointAllowed(config.apiEndpoint);
  const endpoint = config.apiEndpoint.replace(/\/+$/, '');
  const ollama = isOllamaEndpoint(endpoint);
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  // 本地 Ollama 无需任何 Authorization（buildLLMConfig 会填 'local' 占位 Key）
  if (config.apiKey && config.apiKey !== 'local' && !ollama && !isLocalEndpoint(endpoint)) {
    headers.Authorization = `Bearer ${config.apiKey}`;
  }

  if (ollama) {
    const base = endpoint.replace(/\/v1(\/chat\/completions)?$/, '').replace(/\/api\/chat$/, '');
    return {
      url: `${base}/api/chat`,
      headers,
      ollama: true,
      body: {
        model: config.model, messages, stream, think: false,
        options: { temperature, num_predict: maxTokens },
      },
    };
  }
  const url = resolveChatUrl(endpoint);
  return {
    url, headers, ollama: false,
    body: {
      model: config.model, messages, temperature, max_tokens: maxTokens, stream,
      ...(isLocalEndpoint(endpoint) ? { chat_template_kwargs: { enable_thinking: false } } : {}),
    },
  };
}

// ── TF-IDF 语义相关性筛选 ────────────────────────────────────────
function tokenize(text: string): string[] {
  const cjk = text.match(/[\u4e00-\u9fa5]/g) || [];
  const eng = (text.match(/[a-zA-Z]{3,}/g) || []).map((w) => w.toLowerCase());
  return [...cjk, ...eng];
}

function tfidfSimilarity(query: string, doc: string, allDocTexts: string[]): number {
  const qTokens = tokenize(query);
  const dTokens = tokenize(doc);
  if (qTokens.length === 0 || dTokens.length === 0) return 0;
  const vocab = Array.from(new Set([...qTokens, ...dTokens]));
  const N = allDocTexts.length || 1;
  const tf = (tokens: string[], term: string) => tokens.filter((t) => t === term).length / tokens.length;
  const idf = (term: string) => Math.log((N + 1) / (allDocTexts.filter((d) => tokenize(d).includes(term)).length + 1));
  let dot = 0, normQ = 0, normD = 0;
  for (const term of vocab) {
    const idfVal = idf(term);
    const qv = tf(qTokens, term) * idfVal;
    const dv = tf(dTokens, term) * idfVal;
    dot += qv * dv; normQ += qv * qv; normD += dv * dv;
  }
  if (normQ === 0 || normD === 0) return 0;
  return dot / (Math.sqrt(normQ) * Math.sqrt(normD));
}

/**
 * TF-IDF 语义筛选，返回与 query 最相关的 topK 条文档
 */
export function filterByRelevance<T extends { text?: string; content?: string; template?: string; title?: string }>(
  query: string,
  docs: T[],
  topK = 8,
  minScore = 0.02
): T[] {
  if (!query || docs.length === 0) return docs.slice(0, topK);
  const texts = docs.map((d) => [d.title || '', d.text || d.content || d.template || ''].join(' '));
  const scored = docs.map((d, i) => ({ doc: d, score: tfidfSimilarity(query, texts[i], texts) }));
  return scored
    .filter((s) => s.score >= minScore)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK)
    .map((s) => s.doc);
}

/**
 * 构建知识库上下文（政策文件 + 地方知识 + 工作数据）
 * 支持按 kbRefs 引用筛选 + TF-IDF 语义过滤
 */
export function buildKnowledgeContext(params: Record<string, unknown>): string {
  const policies = (params.policyDocs as Array<{ id: string; title: string; category: string; level: string; source: string; content?: string; tags?: string[] }> | undefined) || [];
  const localKnowledge = (params.localKnowledges as Array<{ id: string; title: string; category: string; content: string; source: string }> | undefined) || [];
  const workDatas = (params.workDatas as Array<{ id: string; year: number; category: string; indicator: string; value: number; unit: string; region: string }> | undefined) || [];
  const kbRefs = (params.kbRefs as Array<{ id: string; type: string }> | undefined) || [];
  // query 用于 TF-IDF 语义筛选，由调用方注入最近的用户消息
  const semanticQuery = (params.semanticQuery as string | undefined) || '';

  const hasRefs = kbRefs.length > 0;
  const isPolicySelected = (id: string) => !hasRefs || kbRefs.some((r) => r.id === id && r.type === 'policy');
  const isLocalSelected = (id: string) => !hasRefs || kbRefs.some((r) => r.id === id && r.type === 'local');
  const isWorkDataSelected = (id: string) => !hasRefs || kbRefs.some((r) => r.id === id && r.type === 'workdata');

  const parts: string[] = [];

  // 政策文件：TF-IDF 过滤，最多 12 条
  const preFiltPolicies = policies.filter((p) => isPolicySelected(p.id));
  const selectedPolicies = semanticQuery
    ? filterByRelevance(semanticQuery, preFiltPolicies.map((p) => ({ ...p, text: `${p.title} ${p.category} ${(p.content || '').slice(0, 300)}` })), 12).map((p) => p as typeof preFiltPolicies[0])
    : preFiltPolicies.slice(0, 12);
  if (selectedPolicies.length > 0) {
    parts.push('【已加载政策文件库】');
    selectedPolicies.forEach((p, i) => {
      const lvl = p.level === 'national' ? '国家' : p.level === 'provincial' ? '省级' : p.level === 'city' ? '市级' : '县级';
      // 全文摘要进入上下文：修复前只列标题，勾选知识库对分析内容没有任何影响
      const excerpt = p.content ? `\n   要点：${p.content.replace(/\s+/g, ' ').slice(0, 4000)}` : '';
      const tags = Array.isArray(p.tags) && p.tags.length > 0 ? `，标签：${p.tags.join('、')}` : '';
      parts.push(`${i + 1}. [${lvl}] ${p.title}（来源：${p.source}，类别：${p.category}${tags}）${excerpt}`);
    });
  }

  // 地方知识库：TF-IDF 过滤，最多 8 条
  const preFiltLocal = localKnowledge.filter((k) => isLocalSelected(k.id));
  const selectedLocal = semanticQuery
    ? filterByRelevance(semanticQuery, preFiltLocal.map((k) => ({ ...k, text: `${k.title} ${k.content}` })), 8).map((k) => k as typeof preFiltLocal[0])
    : preFiltLocal.slice(0, 8);
  if (selectedLocal.length > 0) {
    parts.push('\n【已加载地方知识库】');
    selectedLocal.forEach((k, i) => {
      parts.push(`${i + 1}. [${k.category}] ${k.title}：${k.content}（来源：${k.source}）`);
    });
  }

  // 工作数据：不做语义筛选（数值类）
  const selectedWorkData = workDatas.filter((d) => isWorkDataSelected(d.id)).slice(0, 20);
  if (selectedWorkData.length > 0) {
    parts.push('\n【已加载工作数据】');
    selectedWorkData.forEach((d, i) => {
      parts.push(`${i + 1}. ${d.year}年 ${d.category} - ${d.indicator}：${d.value}${d.unit}（${d.region}）`);
    });
  }

  return parts.join('\n');
}
