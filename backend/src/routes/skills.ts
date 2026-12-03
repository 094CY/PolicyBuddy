import { Router } from 'express';
import db from '../db';
import { randomUUID } from 'crypto';
import * as skillService from '../services/skillService';
import { callLLM, type LLMConfig } from '../utils/llm';

const router = Router();

type SkillMdFields = {
  name?: string; version?: string; category?: string; icon?: string;
  author?: string; description?: string; systemPrompt?: string;
  promptPrefix?: string; mdContent?: string;
  triggers?: unknown[]; keywords?: string[]; contexts?: string[];
  priority?: number; autoActivate?: boolean; scenes?: string[];
  extra?: Record<string, string>;
};

/** 把 YAML 数组（JSON 流式或逗号分隔）统一成字符串数组 */
function asArray(v: string): string[] {
  const t = v.trim();
  if (t.startsWith('[')) {
    try {
      const parsed: unknown = JSON.parse(t);
      return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
    } catch { /* 退化为逗号分隔 */ }
  }
  return t.split(/[,，;；]/).map((x) => x.trim()).filter(Boolean);
}

/** 从技能名与描述派生触发词，保证通用 SKILL.md 没有 keywords 也可被匹配 */
function deriveKeywords(name?: string, description?: string): string[] {
  const tokens = `${name || ''} ${description || ''}`.match(/[\u4e00-\u9fa5]{2,}|[A-Za-z0-9]{3,}/g) || [];
  const unique = Array.from(new Set(tokens)).slice(0, 8);
  return unique.length > 0 ? unique : (name ? [name] : []);
}

/** 接受中文分类别名；其他值一律归入 general，不因此拒绝通用技能 */
function normalizeSkillCategory(v?: string): string {
  const c = (v || '').trim().toLowerCase();
  if (['policy', '政策校准', '政策'].includes(c)) return 'policy';
  if (['material', '材料撰写', '材料'].includes(c)) return 'material';
  return 'general';
}

/**
 * 解析技能文件。兼容：
 * 1. Agent Skills 通用规范：SKILL.md = YAML frontmatter（name / description / allowed-tools 等）
 *    + Markdown 正文指令；目录内 scripts/ references/ assets/ 由前端打包进正文附注。
 * 2. 本系统扩展字段：keywords / contexts / triggers / scenes / autoActivate / version 等，
 *    以及 ```system-prompt、```prompt-prefix 代码块。
 * 3. 无 frontmatter 的纯 Markdown（从 H1 提取名称）。
 * 没有 system-prompt 代码块时，Markdown 正文即系统指令，保证通用技能导入后真实生效。
 */
function parseSkillMd(raw: string, fileNameHint?: string): SkillMdFields {
  const result: SkillMdFields = {};
  const text = raw.replace(/^\uFEFF/, '').trim();
  const fmMatch = text.match(/^-{3,}\r?\n([\s\S]*?)\r?\n-{3,}\r?\n?([\s\S]*)$/);
  let body = text;

  if (fmMatch) {
    body = fmMatch[2] || '';
    const lines = fmMatch[1].split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/^([A-Za-z][\w-]*):\s*(.*)$/);
      if (!m) continue;
      const key = m[1].toLowerCase();
      let val = m[2].trim();
      if (val === '|' || val === '>') {
        const parts: string[] = [];
        while (i + 1 < lines.length && /^\s+/.test(lines[i + 1]) && !/^[A-Za-z][\w-]*:/.test(lines[i + 1].trimStart())) {
          parts.push(lines[++i].trim());
        }
        val = val === '|' ? parts.join('\n') : parts.join(' ');
      } else if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      } else {
        // 只有裸值才把行尾注释去掉，引号内或含 # 的描述不被截断
        val = val.replace(/\s+#.*$/, '').trim();
      }
      if (!val) continue;
      if (key === 'name') result.name = val;
      else if (key === 'version') result.version = val;
      else if (key === 'category') result.category = val;
      else if (key === 'icon') result.icon = val;
      else if (key === 'author') result.author = val;
      else if (key === 'description') result.description = val;
      else if (key === 'priority') result.priority = parseInt(val, 10) || 50;
      else if (key === 'autoactivate') result.autoActivate = val === 'true' || val === '1';
      else if (key === 'keywords') result.keywords = asArray(val);
      else if (key === 'contexts') result.contexts = asArray(val);
      else if (key === 'scenes') result.scenes = asArray(val);
      else if (key === 'triggers') result.triggers = asArray(val) as unknown[];
      else {
        result.extra = { ...(result.extra || {}), [key]: val };
      }
    }
  }

  const spMatch = body.match(/```system-prompt\r?\n([\s\S]*?)```/);
  const ppMatch = body.match(/```prompt-prefix\r?\n([\s\S]*?)```/);
  const cleanBody = body
    .replace(/```system-prompt[\s\S]*?```/g, '')
    .replace(/```prompt-prefix[\s\S]*?```/g, '')
    .trim();

  result.mdContent = cleanBody;
  result.systemPrompt = spMatch ? spMatch[1].trim() : cleanBody;
  if (ppMatch) result.promptPrefix = ppMatch[1].trim();

  if (!result.name) {
    const h1 = text.match(/^#\s+(.+)$/m);
    if (h1) result.name = h1[1].trim();
  }
  if (!result.description) {
    const desc = text.match(/^(?:description|Description):\s*(.+)$/m);
    if (desc) result.description = desc[1].trim().replace(/^["']|["']$/g, '');
  }
  if (!result.name && fileNameHint) {
    result.name = fileNameHint.replace(/\.skill\.md$|\.md$/i, '').trim();
  }
  result.category = normalizeSkillCategory(result.category);
  if (!Array.isArray(result.keywords) || result.keywords.length === 0) {
    result.keywords = deriveKeywords(result.name, result.description);
  }
  if (result.autoActivate === undefined) result.autoActivate = true;
  return result;
}

/** 导入字段统一归一化：正文兜底指令、关键词派生、分类白名单 */
function normalizeForImport(parsed: SkillMdFields) {
  const instruction = String(parsed.systemPrompt || parsed.mdContent || '').trim();
  const keywords = (parsed.keywords || []).map((k) => String(k).trim()).filter(Boolean);
  return {
    instruction,
    keywords: keywords.length > 0 ? keywords : deriveKeywords(parsed.name, parsed.description),
    category: normalizeSkillCategory(parsed.category),
    autoActivate: parsed.autoActivate === false ? 0 : 1,
  };
}

/** 导入时按 scenes 字段挂载场景，通用技能未声明场景时不强行绑定 */
function bindScenes(skillId: string, scenes?: string[]): void {
  const allowed = new Set([
    'policy_A', 'policy_B', 'policy_C', 'policy_D', 'policy_E',
    ...Array.from({ length: 7 }, (_, i) => `material_M${i + 1}`),
  ]);
  db.prepare('DELETE FROM skills_scenes WHERE skillId = ?').run(skillId);
  for (const scene of scenes || []) {
    if (!allowed.has(scene)) continue;
    db.prepare('INSERT OR REPLACE INTO skills_scenes (id, skillId, sceneType, isDefault, sortOrder) VALUES (?, ?, ?, ?, ?)')
      .run(randomUUID(), skillId, scene, 0, 0);
  }
}

// ── 获取所有技能 ──────────────────────────────────────────────────
router.get('/', (_req, res) => {
  try {
    const rows = db.prepare('SELECT * FROM skills ORDER BY sortOrder, createdAt').all();
    res.json(rows.map((r: any) => ({
      ...r,
      active: Boolean(r.active),
      autoActivate: Boolean(r.autoActivate),
      triggers: safeArrayParse(r.triggers),
      contexts: safeArrayParse(r.contexts),
      keywords: safeArrayParse(r.keywords),
    })));
  } catch (err) {
    console.error('[Skills] 获取失败:', err);
    res.status(500).json({ error: '获取技能失败' });
  }
});

/** 安全解析数组型 JSON 字段：历史库可能是合法 JSON、裸字符串或 NULL，统一返回数组 */
function safeArrayParse(val: string | null | undefined): unknown[] {
  if (!val) return [];
  if (Array.isArray(val)) return val;
  try {
    const parsed = JSON.parse(val);
    if (Array.isArray(parsed)) return parsed;
    if (parsed === null || parsed === undefined) return [];
    return [parsed];
  } catch {
    // 非 JSON 的历史值（如「关键词1、关键词2」）按常见分隔符拆开，避免前端 .map 崩溃
    return String(val).split(/[,，、;；\n]+/).map((x) => x.trim()).filter(Boolean);
  }
}

// ── 场景查询：获取某场景下的可用技能（必须在 /:id 之前定义） ──────────────
router.get('/scenes/:sceneType', (req, res) => {
  try {
    const sceneSkills = skillService.getSkillsForScene(req.params.sceneType);
    res.json(sceneSkills.map((ss) => ({
      ...ss,
      skill: {
        ...ss.skill,
        active: Boolean(ss.skill.active),
        autoActivate: Boolean(ss.skill.autoActivate),
        triggers: safeArrayParse(ss.skill.triggers as string | null),
        contexts: safeArrayParse(ss.skill.contexts as string | null),
        keywords: safeArrayParse(ss.skill.keywords as string | null),
      },
    })));
  } catch (err) {
    console.error('[Skills] 场景查询失败:', err);
    res.status(500).json({ error: '查询场景技能失败' });
  }
});

// ── 获取所有场景与技能的关联关系（必须在 /:id 之前定义） ──────────────────
router.get('/all-scenes', (_req, res) => {
  try {
    const grouped = skillService.getAllSceneSkills();
    const formatted: Record<string, unknown[]> = {};
    for (const [sceneType, sceneSkills] of Object.entries(grouped)) {
      formatted[sceneType] = sceneSkills.map((ss) => ({
        ...ss,
        skill: {
          ...ss.skill,
          active: Boolean(ss.skill.active),
          autoActivate: Boolean(ss.skill.autoActivate),
          triggers: safeArrayParse(ss.skill.triggers as string | null),
          contexts: safeArrayParse(ss.skill.contexts as string | null),
          keywords: safeArrayParse(ss.skill.keywords as string | null),
        },
      }));
    }
    res.json(formatted);
  } catch (err) {
    console.error('[Skills] 全场景查询失败:', err);
    res.status(500).json({ error: '查询全场景技能失败' });
  }
});

// ── AI 智能生成技能（SSE 流式） ────────────────────────────────────
router.post('/ai-generate/stream', async (req, res) => {
  const { description, mode, existingSkill, apiKey, apiEndpoint, model } = req.body as {
    description: string;
    mode?: 'create' | 'improve';
    existingSkill?: Record<string, unknown>;
    apiKey: string;
    apiEndpoint: string;
    model: string;
  };

  const isLocal = apiEndpoint?.includes('localhost') || apiEndpoint?.includes('127.0.0.1');
  if ((!isLocal && !apiKey) || !apiEndpoint || !model) {
    res.status(400).json({ error: '缺少模型配置参数' });
    return;
  }
  if (!description?.trim()) {
    res.status(400).json({ error: '请提供技能描述' });
    return;
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');

  try {
    const config: LLMConfig = { apiEndpoint, apiKey: apiKey || '', model };

    // 获取现有技能列表作为参考（避免重复）
    const existingSkills = db.prepare('SELECT name, description FROM skills').all() as Array<{ name: string; description: string }>;
    const existingList = existingSkills.slice(0, 20).map((s) => `- ${s.name}：${s.description}`).join('\n');

    const isImprove = mode === 'improve' && existingSkill;

    const systemPrompt = `你是一个专业的 AI 技能设计师。你的任务是根据用户的描述，生成一个完整的「技能配置」。
技能用于定义 AI 助手在特定场景下的行为和角色。

已有技能列表（避免重复）：
${existingList || '（暂无）'}

请严格按以下 JSON 格式输出（不要包含其他内容）：
{
  "name": "技能名称（4-8字，简洁有力）",
  "description": "一句话描述（15-30字）",
  "category": "policy 或 material 或 general",
  "icon": "图标名（从以下选择：Target, FileSearch, Search, ClipboardList, Newspaper, LayoutTemplate, PenTool, BookOpen, BarChart3, Puzzle, FileText, Sparkles, Edit3）",
  "systemPrompt": "系统提示词（核心！200-600字，定义 AI 的角色、职责、输出格式要求。使用第二人称'你'来描述）",
  "promptPrefix": "输入前缀（可选，自动追加在用户输入前，如：'请分析以下内容：'）",
  "mdContent": "技能说明文档（Markdown 格式，包含适用场景、能力说明、使用方法等）",
  "triggers": [{"type": "keyword|taskType|regex", "pattern": "触发模式", "weight": 10}],
  "keywords": ["触发关键词1", "关键词2"],
  "contexts": ["适用场景标识，如 policy_A, material_M1, chat"],
  "priority": 50,
  "autoActivate": true
}

分类选择指南：
- policy：政策分析、合规审查、政策解读类
- material：公文撰写、报告生成、材料辅助类
- general：通用对话、数据查询、知识管理类

图标选择指南：
- Target：目标/精准类 | FileSearch：审查/搜索类 | Search：查询类
- ClipboardList：清单/检查类 | Newspaper：新闻/宣传类 | LayoutTemplate：模板类
- PenTool：写作/创作类 | BookOpen：知识/学习类 | BarChart3：数据/分析类
- Puzzle：通用/拼接类 | FileText：文档类 | Sparkles：智能/魔法类 | Edit3：编辑类

智能激活配置指南：
- triggers：定义自动触发条件（keyword=关键词匹配，taskType=任务类型匹配，regex=正则匹配）
- keywords：提取3-6个核心关键词
- contexts：根据 category 推断（policy→policy_A/policy_B，material→material_M1-M7，general→chat）
- priority：50=默认，重要技能60-80，辅助技能30-40
- autoActivate：是否建议自动激活`;

    let userPrompt: string;
    if (isImprove) {
      userPrompt = `请改进以下技能配置：\n\n当前配置：\n${JSON.stringify(existingSkill, null, 2)}\n\n改进要求：${description}`;
    } else {
      userPrompt = `请根据以下描述创建一个新的 AI 技能：\n\n${description}`;
    }

    const llmMessages = [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ];

    // 调用 LLM 流式生成
    const endpoint = config.apiEndpoint.replace(/\/+$/, '');
    const url = endpoint.endsWith('/chat/completions') ? endpoint : `${endpoint}/chat/completions`;
    const llmRes = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {}),
      },
      body: JSON.stringify({
        model: config.model,
        messages: llmMessages,
        temperature: 0.7,
        max_tokens: 4000,
        stream: true,
      }),
      signal: AbortSignal.timeout(120_000),
    });

    if (!llmRes.ok || !llmRes.body) {
      res.write(`data: ${JSON.stringify({ type: 'error', message: `LLM API error ${llmRes.status}` })}\n\n`);
      res.end();
      return;
    }

    const reader = llmRes.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    let accumulated = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split('\n');
      buf = lines.pop() || '';
      for (const line of lines) {
        const trimmed = line.replace(/^data:\s*/, '').trim();
        if (!trimmed || trimmed === '[DONE]') continue;
        try {
          const json = JSON.parse(trimmed);
          const delta = json.choices?.[0]?.delta?.content || '';
          if (delta) {
            accumulated += delta;
            res.write(`data: ${JSON.stringify({ type: 'delta', content: delta })}\n\n`);
          }
        } catch { /* skip */ }
      }
    }

    // 尝试解析完整 JSON 并验证
    res.write(`data: ${JSON.stringify({ type: 'done', raw: accumulated })}\n\n`);
    res.end();
  } catch (err) {
    console.error('[Skills] AI 生成失败:', err);
    res.write(`data: ${JSON.stringify({ type: 'error', message: err instanceof Error ? err.message : 'AI 生成失败' })}\n\n`);
    res.end();
  }
});

// ── 获取单个技能详情 ──────────────────────────────────────────────
router.get('/:id', (req, res) => {
  try {
    const detail = skillService.getSkillDetail(req.params.id);
    if (!detail) {
      res.status(404).json({ error: '技能不存在' });
      return;
    }
    res.json(detail);
  } catch (err) {
    console.error('[Skills] 获取详情失败:', err);
    res.status(500).json({ error: '获取技能详情失败' });
  }
});

// ── 导入 .skill.md 内容（前端解析后发送文本） ─────────────────────
router.post('/import-md', (req, res) => {
  try {
    const { content, fileName } = req.body as { content: string; fileName?: string };
    if (!content || typeof content !== 'string') {
      res.status(400).json({ error: '缺少 content 字段' });
      return;
    }

    const parsed = parseSkillMd(content, fileName);
    if (!parsed.name) {
      res.status(400).json({ error: 'skill 文件缺少 name 字段（请在 frontmatter 中添加 name: 技能名称）' });
      return;
    }

    // 检查同名技能
    const existing = db.prepare('SELECT id FROM skills WHERE name = ?').get(parsed.name) as { id: string } | undefined;
    if (existing) {
      // 同名属于可预期的导入流程，不返回 HTTP 错误，避免浏览器把冲突记成网络错误
      res.json({
        conflict: true,
        error: `同名技能「${parsed.name}」已存在`,
        existingId: existing.id,
        parsed,
      });
      return;
    }

    // 格式规范：通用 SKILL.md 的 Markdown 正文即系统指令；关键词缺省时由名称与描述派生。
    const normalized = normalizeForImport(parsed);
    const promptText = normalized.instruction;
    if (promptText.length < 10) {
      res.status(400).json({ error: '技能缺少可执行指令（Markdown 正文或 system-prompt 至少 10 字）' });
      return;
    }
    const keywords = normalized.keywords;
    if (keywords.length === 0) {
      res.status(400).json({ error: '技能至少需要一个触发关键词' });
      return;
    }
    if (!['policy', 'material', 'general'].includes(normalized.category)) {
      res.status(400).json({ error: '技能分类只能是 policy / material / general' });
      return;
    }

    const id = randomUUID();
    const maxOrder = db.prepare('SELECT COALESCE(MAX(sortOrder), 0) as m FROM skills').get() as { m: number };
    db.prepare(
      `INSERT INTO skills (id, name, description, category, icon, active, source, systemPrompt, promptPrefix, mdContent, version, author, sortOrder, triggers, priority, contexts, keywords, autoActivate)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      parsed.name,
      parsed.description || '',
      normalized.category,
      parsed.icon || 'Puzzle',
      1,
      'imported',
      promptText,
      parsed.promptPrefix || null,
      parsed.mdContent || null,
      parsed.version || '1.0.0',
      parsed.author || '自定义',
      maxOrder.m + 1,
      parsed.triggers ? JSON.stringify(parsed.triggers) : null,
      parsed.priority ?? 50,
      parsed.contexts ? JSON.stringify(parsed.contexts) : null,
      JSON.stringify(keywords),
      normalized.autoActivate,
    );
    bindScenes(id, parsed.scenes);

    res.json({ id, success: true, name: parsed.name });
  } catch (err) {
    console.error('[Skills] 导入失败:', err);
    res.status(500).json({ error: '导入技能失败' });
  }
});

// ── 覆盖更新同名技能 ─────────────────────────────────────────────
router.post('/import-md/overwrite', (req, res) => {
  try {
    const { content, existingId, fileName } = req.body as { content: string; existingId: string; fileName?: string };
    if (!content || !existingId) {
      res.status(400).json({ error: '缺少必要参数' });
      return;
    }

    const parsed = parseSkillMd(content, fileName);
    if (!parsed.name) {
      res.status(400).json({ error: '缺少 name 字段' });
      return;
    }
    const normalized = normalizeForImport(parsed);
    if (normalized.instruction.length < 10) {
      res.status(400).json({ error: '技能缺少可执行指令（Markdown 正文或 system-prompt 至少 10 字）' });
      return;
    }

    const skill = db.prepare('SELECT source FROM skills WHERE id = ?').get(existingId) as { source: string } | undefined;
    if (!skill) {
      res.status(404).json({ error: '技能不存在' });
      return;
    }
    if (skill.source === 'builtin') {
      res.status(403).json({ error: '内置技能不可覆盖' });
      return;
    }

    db.prepare(
      `UPDATE skills SET name=?, description=?, category=?, icon=?, systemPrompt=?, promptPrefix=?, mdContent=?, version=?, author=?,
         triggers=?, priority=?, contexts=?, keywords=?, autoActivate=?
       WHERE id=?`
    ).run(
      parsed.name,
      parsed.description || '',
      normalized.category,
      parsed.icon || 'Puzzle',
      normalized.instruction,
      parsed.promptPrefix || null,
      parsed.mdContent || null,
      parsed.version || '1.0.0',
      parsed.author || '自定义',
      parsed.triggers ? JSON.stringify(parsed.triggers) : null,
      parsed.priority ?? 50,
      parsed.contexts ? JSON.stringify(parsed.contexts) : null,
      JSON.stringify(normalized.keywords),
      normalized.autoActivate,
      existingId,
    );
    bindScenes(existingId, parsed.scenes);

    res.json({ id: existingId, success: true, name: parsed.name });
  } catch (err) {
    console.error('[Skills] 覆盖更新失败:', err);
    res.status(500).json({ error: '更新技能失败' });
  }
});

// ── 手动创建技能 ─────────────────────────────────────────────────
router.post('/', (req, res) => {
  try {
    const { name, description, category, icon, systemPrompt, promptPrefix, mdContent, version, author, triggers, priority, contexts, keywords, autoActivate } = req.body;
    if (!name) {
      res.status(400).json({ error: '技能名称必填' });
      return;
    }
    const id = randomUUID();
    const maxOrder = db.prepare('SELECT COALESCE(MAX(sortOrder), 0) as m FROM skills').get() as { m: number };
    db.prepare(
      `INSERT INTO skills (id, name, description, category, icon, active, source, systemPrompt, promptPrefix, mdContent, version, author, sortOrder, triggers, priority, contexts, keywords, autoActivate)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      name,
      description || '',
      category || 'general',
      icon || 'Puzzle',
      1,
      'custom',
      systemPrompt || null,
      promptPrefix || null,
      mdContent || null,
      version || '1.0.0',
      author || '自定义',
      maxOrder.m + 1,
      triggers ? JSON.stringify(triggers) : null,
      priority ?? 50,
      contexts ? JSON.stringify(contexts) : null,
      keywords ? JSON.stringify(keywords) : null,
      autoActivate ? 1 : 0,
    );
    res.json({ id, success: true });
  } catch (err) {
    console.error('[Skills] 创建失败:', err);
    res.status(500).json({ error: '创建技能失败' });
  }
});

// ── 更新技能（编辑） ─────────────────────────────────────────────
router.put('/:id', (req, res) => {
  try {
    const { id } = req.params;
    const { name, description, category, icon, systemPrompt, promptPrefix, mdContent, version, triggers, priority, contexts, keywords, autoActivate } = req.body;

    const skill = db.prepare('SELECT source FROM skills WHERE id = ?').get(id) as { source: string } | undefined;
    if (!skill) {
      res.status(404).json({ error: '技能不存在' });
      return;
    }
    if (skill.source === 'builtin') {
      res.status(403).json({ error: '内置技能不可编辑，请禁用后导入自定义版本' });
      return;
    }

    db.prepare(
      `UPDATE skills SET name=?, description=?, category=?, icon=?, systemPrompt=?, promptPrefix=?, mdContent=?, version=?, triggers=?, priority=?, contexts=?, keywords=?, autoActivate=?
       WHERE id=?`
    ).run(
      name, description || '', category || 'general', icon || 'Puzzle',
      systemPrompt || null, promptPrefix || null, mdContent || null, version || '1.0.0',
      triggers ? JSON.stringify(triggers) : null,
      priority ?? 50,
      contexts ? JSON.stringify(contexts) : null,
      keywords ? JSON.stringify(keywords) : null,
      autoActivate ? 1 : 0,
      id,
    );

    res.json({ success: true });
  } catch (err) {
    console.error('[Skills] 编辑失败:', err);
    res.status(500).json({ error: '编辑技能失败' });
  }
});

// ── 切换激活状态 ─────────────────────────────────────────────────
router.patch('/:id/active', (req, res) => {
  try {
    const { id } = req.params;
    const { active } = req.body;
    const result = db.prepare('UPDATE skills SET active = ? WHERE id = ?').run(active ? 1 : 0, id);
    if (result.changes === 0) {
      res.status(404).json({ error: '技能不存在' });
      return;
    }
    res.json({ success: true });
  } catch (err) {
    console.error('[Skills] 更新状态失败:', err);
    res.status(500).json({ error: '更新技能状态失败' });
  }
});

// ── 删除技能 ─────────────────────────────────────────────────────
router.delete('/:id', (req, res) => {
  try {
    const { id } = req.params;
    const skill = db.prepare('SELECT source FROM skills WHERE id = ?').get(id) as { source: string } | undefined;
    if (!skill) {
      res.status(404).json({ error: '技能不存在' });
      return;
    }
    if (skill.source === 'builtin') {
      res.status(403).json({ error: '内置技能不可删除，只能禁用' });
      return;
    }
    db.prepare('DELETE FROM skills WHERE id = ?').run(id);
    res.json({ success: true });
  } catch (err) {
    console.error('[Skills] 删除失败:', err);
    res.status(500).json({ error: '删除技能失败' });
  }
});

// ── 导出技能为 .skill.md 格式（含 v3 字段） ────────────────────────────
router.get('/:id/export', (req, res) => {
  try {
    const md = skillService.exportSkillAsMarkdown(req.params.id);
    if (!md) {
      res.status(404).json({ error: '技能不存在' });
      return;
    }
    const row = db.prepare('SELECT name FROM skills WHERE id = ?').get(req.params.id) as { name: string } | undefined;
    res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(row?.name || 'skill')}.skill.md"`);
    res.send(md);
  } catch (err) {
    console.error('[Skills] 导出失败:', err);
    res.status(500).json({ error: '导出技能失败' });
  }
});

// ── 智能匹配：根据内容匹配技能 ──────────────────────────────────────
router.post('/match', (req, res) => {
  try {
    const { content, context } = req.body as {
      content: string;
      context?: { page?: string; taskType?: 'policy' | 'material' | 'chain' | 'general'; sceneId?: string; fileType?: string };
    };
    if (!content || typeof content !== 'string') {
      res.status(400).json({ error: '缺少 content 字段' });
      return;
    }
    const matches = skillService.matchSkillsByContent(content, context || {});
    // 限制返回前 5 个匹配结果
    res.json(matches.slice(0, 5).map((m) => ({
      skill: {
        ...m.skill,
        active: Boolean(m.skill.active),
        autoActivate: Boolean(m.skill.autoActivate),
      },
      score: m.score,
      matchedTriggers: m.matchedTriggers,
    })));
  } catch (err) {
    console.error('[Skills] 匹配失败:', err);
    res.status(500).json({ error: '技能匹配失败' });
  }
});

// ── 批量切换激活状态 ───────────────────────────────────────────────
router.post('/batch-toggle', (req, res) => {
  try {
    const { ids, active } = req.body as { ids: string[]; active: boolean };
    if (!Array.isArray(ids) || ids.length === 0) {
      res.status(400).json({ error: '缺少 ids 数组' });
      return;
    }
    const result = skillService.batchToggleSkills(ids, active);
    res.json({ success: true, updated: result.updated });
  } catch (err) {
    console.error('[Skills] 批量切换失败:', err);
    res.status(500).json({ error: '批量切换失败' });
  }
});

// ── 查询技能已挂载的场景 ──────────────────────────────────────────
router.get('/:id/scenes', (req, res) => {
  try {
    const rows = db.prepare('SELECT sceneType FROM skills_scenes WHERE skillId = ? ORDER BY sceneType')
      .all(req.params.id) as Array<{ sceneType: string }>;
    res.json(rows.map((r) => r.sceneType));
  } catch (err) {
    console.error('[Skills] 场景查询失败:', err);
    res.status(500).json({ error: '场景查询失败' });
  }
});

// ── 绑定技能到场景 ────────────────────────────────────────────────
router.post('/:id/scene', (req, res) => {
  try {
    const { sceneType, isDefault, sortOrder } = req.body as {
      sceneType: string;
      isDefault?: number;
      sortOrder?: number;
    };
    if (!sceneType) {
      res.status(400).json({ error: '缺少 sceneType' });
      return;
    }
    const id = skillService.bindSkillToScene(req.params.id, sceneType, isDefault || 0, sortOrder || 0);
    res.json({ success: true, id });
  } catch (err) {
    console.error('[Skills] 绑定场景失败:', err);
    res.status(500).json({ error: '绑定场景失败' });
  }
});

// ── 解除技能与场景的绑定 ──────────────────────────────────────────
router.delete('/:id/scene/:sceneType', (req, res) => {
  try {
    const result = skillService.unbindSkillFromScene(req.params.id, req.params.sceneType);
    res.json({ success: true, deleted: result.deleted });
  } catch (err) {
    console.error('[Skills] 解绑场景失败:', err);
    res.status(500).json({ error: '解绑场景失败' });
  }
});

export default router;
