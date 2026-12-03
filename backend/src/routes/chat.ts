import { Router } from 'express';
import { randomUUID } from 'crypto';
import db from '../db';
import { writeAudit, operatorFromReq } from '../utils/audit';
import { callLLM, buildKnowledgeContext, buildLLMRequest, type LLMConfig } from '../utils/llm';
import * as skillService from '../services/skillService';
import { isModelUsable } from '../utils/modelConfig';
import { resolveUser } from '../utils/session';

const router = Router();

/**
 * 会话接口的用户身份只从 Authorization 中的签名令牌解析，
 * 不信任 query/body 传入的 userId，避免任意读写他人数据。
 * 返回 null 时调用方应返回 401。
 */
function resolveUserId(req: { headers: Record<string, unknown> }): string | null {
  const auth = req.headers.authorization;
  if (typeof auth !== 'string' || !auth.startsWith('Bearer ')) return null;
  const user = resolveUser(auth.slice(7).trim());
  return user?.id || null;
}

/** 安全解析会话消息 JSON，单条脏数据不应让整个列表 500 */
function safeParseMessages(raw: string | undefined): unknown[] {
  try { const v = JSON.parse(raw || '[]'); return Array.isArray(v) ? v : []; }
  catch { return []; }
}

function buildSystemPrompt(
  params: Record<string, unknown>,
  memory: Record<string, string | undefined>,
  searchResult?: string,
  skill?: { name: string; description: string; systemPrompt?: string; mdContent?: string; promptPrefix?: string }
): string {
  const kbContext = buildKnowledgeContext(params);
  return buildSystemPromptWithKb(kbContext, memory, searchResult, skill);
}

function buildSystemPromptWithKb(
  kbContext: string,
  memory: Record<string, string | undefined>,
  searchResult?: string,
  skill?: { name: string; description: string; systemPrompt?: string; mdContent?: string; promptPrefix?: string }
): string {
  const parts: string[] = [];
  // 若技能有系统指令（systemPrompt 或 Markdown 正文），优先使用它作为主角色定义
  const skillInstruction = skill?.systemPrompt || skill?.mdContent || '';
  if (skillInstruction) {
    parts.push(skillInstruction);
    parts.push(`\n（以上是「${skill?.name || ''}」技能的专属系统指令）`);
  } else {
    parts.push('你是一位专业的农业农村政策助手，擅长政策解读、材料撰写、数据分析等工作。');
    if (skill) {
      parts.push(`\n【当前激活技能：${skill.name}】`);
      parts.push(skill.description);
    }
  }
  const memParts: string[] = [];
  if (memory.identity) memParts.push(`用户身份：${memory.identity}`);
  if (memory.preferences) memParts.push(`用户偏好：${memory.preferences}`);
  if (memory.soul) memParts.push(`用户特征：${memory.soul}`);
  if (memory.norms) memParts.push(`工作规范：${memory.norms}`);
  if (memory.notes) memParts.push(`补充备注：${memory.notes}`);
  if (memParts.length > 0) parts.push('\n【用户记忆档案】\n' + memParts.join('\n'));

  if (kbContext) parts.push('\n【知识库上下文】\n' + kbContext);
  return parts.join('\n');
}

/** 从 DB 读取知识库引用的真实内容，拼成 LLM 可用的上下文 */
function buildRealKbContext(
  kbRefs: Array<{ id: string; type: string }> | undefined,
  policyDocs: unknown[],
  localKnowledges: unknown[],
  workDatas: unknown[],
  semanticQuery: string
): string {
  const parts: string[] = [];

  if (kbRefs && kbRefs.length > 0) {
    // 优先从 DB 读取被引用条目的真实文本内容
    const policyIds = kbRefs.filter((r) => r.type === 'policy').map((r) => r.id);
    const localIds = kbRefs.filter((r) => r.type === 'local').map((r) => r.id);
    const workdataIds = kbRefs.filter((r) => r.type === 'workdata').map((r) => r.id);

    if (policyIds.length > 0) {
      const rows = policyIds.map((id) => {
        try {
          return db.prepare('SELECT title, content FROM policy_docs WHERE id = ?').get(id) as { title: string; content?: string } | undefined;
        } catch { return undefined; }
      }).filter(Boolean) as { title: string; content?: string }[];
      if (rows.length > 0) {
        parts.push('【引用政策文件（全文）】');
        rows.filter((r) => r.content?.trim()).forEach((r, i) => {
          parts.push(`${i + 1}. 《${r.title}》\n${(r.content || '').slice(0, 8000)}`);
        });
        if (rows.some((r) => !r.content?.trim())) {
          parts.push('（部分引用政策尚未解析出正文，已跳过，不得据此推断条款内容）');
        }
      }
    }

    if (localIds.length > 0) {
      const rows = localIds.map((id) => {
        try {
          return db.prepare('SELECT title, content FROM local_knowledge WHERE id = ?').get(id) as { title: string; content?: string } | undefined;
        } catch {
          try {
            return db.prepare('SELECT title, content FROM local_knowledge WHERE id = ?').get(id) as { title: string; content?: string } | undefined;
          } catch { return undefined; }
        }
      }).filter(Boolean) as { title: string; content?: string }[];
      if (rows.length > 0) {
        parts.push('\n【引用地方知识（全文）】');
        rows.forEach((r, i) => {
          parts.push(`${i + 1}. 【${r.title}】\n${(r.content || '').slice(0, 4000)}`);
        });
      }
    }

    if (workdataIds.length > 0) {
      const wds = workdataIds.map((id) => {
        try {
          return db.prepare('SELECT year, category, indicator, value, unit, region FROM work_data WHERE id = ?').get(id) as { year: number; category: string; indicator: string; value: number; unit: string; region: string } | undefined;
        } catch { return undefined; }
      }).filter(Boolean);
      if (wds.length > 0) {
        parts.push('\n【引用工作数据】');
        wds.forEach((d: any, i: number) => {
          parts.push(`${i + 1}. ${d.year}年 ${d.category} - ${d.indicator}：${d.value}${d.unit}（${d.region}）`);
        });
      }
    }
  } else {
    // 无精确引用时，走原有 metadata 元数据列表 + TF-IDF 筛选
    return buildKnowledgeContext({ policyDocs, localKnowledges, workDatas, semanticQuery });
  }

  return parts.join('\n');
}

router.post('/', async (req, res) => {
  const { messages, apiKey, apiEndpoint, model, kbRefs, policyDocs, localKnowledges, workDatas, userId, skillId } = req.body as {
    messages: Array<{ role: string; content: string }>;
    apiKey: string;
    apiEndpoint: string;
    model: string;
    kbRefs?: Array<{ id: string; type: string }>;
    policyDocs?: unknown[];
    localKnowledges?: unknown[];
    workDatas?: unknown[];
    userId?: string;
    skillId?: string;
  };

  // 统一口径：本地端点无需 apiKey，云端必须提供
  if (!isModelUsable({ apiEndpoint, apiKey, model })) {
    res.status(400).json({ error: '缺少模型配置参数（云端模型需 API Key）' });
    return;
  }
  if (!messages || !Array.isArray(messages) || messages.length === 0) {
    res.status(400).json({ error: '消息列表不能为空' });
    return;
  }

  try {
    const memory = {};
    const config: LLMConfig = { apiEndpoint, apiKey: apiKey || '', model };

    let skill: { name: string; description: string; systemPrompt?: string; mdContent?: string; promptPrefix?: string } | undefined;
    if (skillId) {
      skill = skillService.getSkillForChat(skillId);
    }
    // 若无显式 skillId，尝试智能匹配
    if (!skill && messages.length > 0) {
      const lastUserMsg = [...messages].reverse().find((m) => m.role === 'user');
      if (lastUserMsg) {
        const matched = skillService.matchBestSkill(lastUserMsg.content, { page: 'chat', taskType: 'general' });
        if (matched) {
          skill = skillService.getSkillForChat(matched.skill.id);
        }
      }
    }
    // 若技能有 promptPrefix，追加到最后一条用户消息前
    if (skill?.promptPrefix && messages.length > 0) {
      const lastUserIdx = [...messages].reverse().findIndex((m: { role: string }) => m.role === 'user');
      if (lastUserIdx !== -1) {
        const realIdx = messages.length - 1 - lastUserIdx;
        messages[realIdx] = { ...messages[realIdx], content: `${skill.promptPrefix}\n${messages[realIdx].content}` };
      }
    }

    const lastUserMsg = [...messages].reverse().find((m) => m.role === 'user');
    const semanticQuery = lastUserMsg?.content?.substring(0, 200) || '';

    // 使用真实内容的知识库上下文（优先从 DB 读文件内容）
    const kbContext = buildRealKbContext(kbRefs, policyDocs as unknown[], localKnowledges as unknown[], workDatas as unknown[], semanticQuery);
    const systemPrompt = buildSystemPromptWithKb(kbContext, memory, undefined, skill);
    const fullMessages = [{ role: 'system', content: systemPrompt }, ...messages];
    const content = await callLLM(config, fullMessages);

    res.json({ content, matchedSkill: skill ? { id: skillId || '', name: skill.name } : undefined });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    res.status(500).json({ error: message });
  }
});

// ── 流式对话接口（SSE） ──
router.post('/stream', async (req, res) => {
  const { messages, apiKey, apiEndpoint, model, kbRefs, policyDocs, localKnowledges, workDatas, userId, skillId } = req.body as {
    messages: Array<{ role: string; content: string }>;
    apiKey: string;
    apiEndpoint: string;
    model: string;
    kbRefs?: Array<{ id: string; type: string }>;
    policyDocs?: unknown[];
    localKnowledges?: unknown[];
    workDatas?: unknown[];
    userId?: string;
    skillId?: string;
  };

  // 统一口径：本地端点无需 apiKey，云端必须提供
  if (!isModelUsable({ apiEndpoint, apiKey, model })) {
    res.status(400).json({ error: '缺少模型配置参数（云端模型需 API Key）' });
    return;
  }
  if (!messages || !Array.isArray(messages) || messages.length === 0) {
    res.status(400).json({ error: '消息列表不能为空' });
    return;
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');

  try {
    const memory = {};
    const config: LLMConfig = { apiEndpoint, apiKey: apiKey || '', model };

    let skill: { name: string; description: string; systemPrompt?: string; mdContent?: string; promptPrefix?: string } | undefined;
    if (skillId) {
      skill = skillService.getSkillForChat(skillId);
    }
    // 若无显式 skillId，尝试智能匹配
    if (!skill && messages.length > 0) {
      const lastUserMsg = [...messages].reverse().find((m) => m.role === 'user');
      if (lastUserMsg) {
        const matched = skillService.matchBestSkill(lastUserMsg.content, { page: 'chat', taskType: 'general' });
        if (matched) {
          skill = skillService.getSkillForChat(matched.skill.id);
        }
      }
    }
    // 若技能有 promptPrefix，追加到最后一条用户消息前
    if (skill?.promptPrefix && messages.length > 0) {
      const lastUserIdx = [...messages].reverse().findIndex((m: { role: string }) => m.role === 'user');
      if (lastUserIdx !== -1) {
        const realIdx = messages.length - 1 - lastUserIdx;
        messages[realIdx] = { ...messages[realIdx], content: `${skill.promptPrefix}\n${messages[realIdx].content}` };
      }
    }

    // 若技能是智能匹配的，通知前端
    if (skill && !skillId) {
      res.write(`data: ${JSON.stringify({ type: 'skill_matched', skill: { name: skill.name } })}\n\n`);
    }

    const lastUserMsg = [...messages].reverse().find((m) => m.role === 'user');
    const semanticQuery = lastUserMsg?.content?.substring(0, 200) || '';

    const kbContext = buildRealKbContext(kbRefs, policyDocs as unknown[], localKnowledges as unknown[], workDatas as unknown[], semanticQuery);
    const systemPrompt = buildSystemPromptWithKb(kbContext, memory, undefined, skill);
    const fullMessages = [{ role: 'system', content: systemPrompt }, ...messages];

    // 统一请求描述：Ollama 推理型模型用原生 /api/chat + think:false，避免 content 恒为空
    const req = buildLLMRequest(config, fullMessages, { temperature: 0.7, maxTokens: 4000, stream: true });
    const llmRes = await fetch(req.url, {
      method: 'POST',
      headers: req.headers,
      body: JSON.stringify(req.body),
      signal: AbortSignal.timeout(180_000),
    });

    if (!llmRes.ok || !llmRes.body) {
      const errBody = await llmRes.text().catch(() => '');
      res.write(`data: ${JSON.stringify({ type: 'error', content: `模型服务 HTTP ${llmRes.status}${errBody ? `：${errBody.slice(0, 200)}` : ''}` })}\n\n`);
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
          const json = JSON.parse(trimmed) as {
            choices?: Array<{ delta?: { content?: string } }>;
            message?: { content?: string };
          };
          const delta = req.ollama
            ? (json.message?.content || '')
            : (json.choices?.[0]?.delta?.content || '');
          if (delta) {
            accumulated += delta;
            res.write(`data: ${JSON.stringify({ type: 'delta', content: delta })}\n\n`);
          }
        } catch { /* skip */ }
      }
    }

    res.write(`data: [DONE]\n\n`);
    res.end();

    // 异步触发记忆更新
    if (userId && messages.length >= 2) {
    }

  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    res.write(`data: [ERROR] ${msg}\n\n`);
    res.end();
  }
});

router.get('/sessions', (req, res) => {
  const userId = resolveUserId(req);
  if (!userId) { res.status(401).json({ error: '未授权：缺少登录身份' }); return; }
  const rows = db.prepare('SELECT * FROM chat_sessions WHERE userId = ? ORDER BY updatedAt DESC').all(userId) as Array<{
    id: string; userId: string; title: string; messages: string; createdAt: string; updatedAt: string;
  }>;
  res.json(rows.map((r) => ({ ...r, messages: safeParseMessages(r.messages) })));
});

router.get('/sessions/:id', (req, res) => {
  const userId = resolveUserId(req);
  if (!userId) { res.status(401).json({ error: '未授权：缺少登录身份' }); return; }
  const row = db.prepare('SELECT * FROM chat_sessions WHERE id = ? AND userId = ?').get(req.params.id, userId) as {
    id: string; userId: string; title: string; messages: string; createdAt: string; updatedAt: string;
  } | undefined;
  if (!row) { res.status(404).json({ error: '会话不存在或无权访问' }); return; }
  res.json({ ...row, messages: safeParseMessages(row.messages) });
});

router.post('/sessions', (req, res) => {
  const userId = resolveUserId(req);
  if (!userId) { res.status(401).json({ error: '未授权：缺少登录身份' }); return; }
  const { title, messages } = req.body as { title: string; messages: unknown[] };
  if (!title) { res.status(400).json({ error: '缺少必要字段' }); return; }
  const id = `cs_${randomUUID()}`;
  const now = new Date().toISOString();
  db.prepare('INSERT INTO chat_sessions (id, userId, title, messages, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?)')
    .run(id, userId, title, JSON.stringify(messages || []), now, now);
  writeAudit({ userId, action: 'chat_session', detail: `保存对话：${title}`, paramsSnapshot: { sessionId: id, turns: (messages || []).length } });
  res.json({ id });
});

router.put('/sessions/:id', (req, res) => {
  const userId = resolveUserId(req);
  if (!userId) { res.status(401).json({ error: '未授权：缺少登录身份' }); return; }
  const { title, messages } = req.body as { title?: string; messages?: unknown[] };
  const now = new Date().toISOString();
  const existing = db.prepare('SELECT id, title, messages FROM chat_sessions WHERE id = ? AND userId = ?').get(req.params.id, userId) as
    | { id: string; title: string; messages: string }
    | undefined;
  if (!existing) { res.status(404).json({ error: '会话不存在或无权修改' }); return; }
  db.prepare('UPDATE chat_sessions SET title = ?, messages = ?, updatedAt = ? WHERE id = ?')
    .run(title ?? existing.title, JSON.stringify(messages ?? safeParseMessages(existing.messages)), now, req.params.id);
  if (title !== undefined && title !== existing.title) {
    writeAudit({ userId, action: 'chat_rename', detail: `重命名对话：${title}` });
  }
  res.json({ success: true });
});

router.delete('/sessions/:id', (req, res) => {
  const userId = resolveUserId(req);
  if (!userId) { res.status(401).json({ error: '未授权：缺少登录身份' }); return; }
  const result = db.prepare('DELETE FROM chat_sessions WHERE id = ? AND userId = ?').run(req.params.id, userId);
  if (result.changes === 0) { res.status(404).json({ error: '会话不存在或无权删除' }); return; }
  res.json({ success: true });
});

export default router;
