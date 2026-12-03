import { Router } from 'express';
import multer from 'multer';
import db from '../db';
import { writeAudit, operatorFromReq } from '../utils/audit';
import { v4 as uuidv4 } from 'uuid';
import fs from 'fs';
import path from 'path';
import { callLLM, buildKnowledgeContext, type LLMConfig } from '../utils/llm';
import { parseFile } from '../utils/fileParser';
import { UPLOADS_DIR, resolveFilePath } from '../utils/paths';
import { fixFileName, fixedExt } from '../utils/fixFilename';
import { buildLLMConfig, isModelUsable } from '../utils/modelConfig';
import * as skillService from '../services/skillService';

const router = Router();

// ─────────────────────────────────────────────
// 僵尸任务清理：上传后从未分析（uploaded）且超时的记录无历史价值
// 服务启动时执行一次 + 提供 REST 接口供前端手动触发
// ─────────────────────────────────────────────
const ZOMBIE_MAX_AGE_HOURS = 24; // 上传超过24h仍未发起分析 → 视为废弃
const ZOMBIE_STATUSES = ['uploaded', 'idle'];

export function cleanupZombieTasks(): { removed: number } {
  try {
    const cutoff = Date.now() - ZOMBIE_MAX_AGE_HOURS * 3600 * 1000;
    const rows = db.prepare(
      `SELECT id, filePath, createdAt FROM tasks WHERE status IN (${ZOMBIE_STATUSES.map(() => '?').join(',')})`
    ).all(...ZOMBIE_STATUSES) as Array<{ id: string; filePath?: string; createdAt: string }>;
    let removed = 0;
    for (const t of rows) {
      // 无有效创建时间的孤儿记录直接清理
      const ts = t.createdAt ? Date.parse(t.createdAt.replace(' ', 'T')) : NaN;
      const stale = Number.isNaN(ts) || ts < cutoff;
      if (!stale) continue;
      // 清理上传文件
      if (t.filePath) {
        try {
          const fp = resolveFilePath(t.filePath);
          if (fs.existsSync(fp)) fs.unlinkSync(fp);
        } catch { /* 关联文件或表可能已不存在，主流程继续 */ }
      }
      db.prepare('DELETE FROM tasks WHERE id = ?').run(t.id);
      try { db.prepare('DELETE FROM deadlines WHERE taskId = ?').run(t.id); } catch { /* 时间节点表可能尚未创建，不影响任务删除 */ }
      removed++;
    }
    if (removed > 0) console.log(`[tasks] 启动清理：移除 ${removed} 条无效任务记录`);
    return { removed };
  } catch (err) {
    console.error('[tasks] 僵尸任务清理失败:', err);
    return { removed: 0 };
  }
}
// 启动时清理（延迟2秒，避开启动高峰）
setTimeout(cleanupZombieTasks, 2000);

// ─────────────────────────────────────────────
// 角色差异化指令
// ─────────────────────────────────────────────
function buildRoleInstruction(role: string): string {
  const map: Record<string, string> = {
    drafter: '【输出视角：起草人】请重点关注文件表述是否准确、逻辑是否清晰、要素是否齐全。偏差描述要具体指出"哪里写错了、应该怎么改"，建议要可直接落地执行。',
    reviewer: '【输出视角：审稿人】请重点关注文件是否存在逻辑漏洞、数据矛盾、与上级政策的冲突点。输出侧重风险识别，对每条偏差给出严重程度判断和修改优先级。',
    leader: '【输出视角：决策领导】请重点关注文件是否符合上级精神、是否体现工作亮点、决策依据是否充分。summary 要提炼为一页纸决策参考，issues 和 recommendations 要简明扼要。',
    executor: '【输出视角：基层执行者】请重点关注文件任务是否明确、责任是否清晰、时间节点是否合理。actionList 要细化到具体执行步骤、责任单位和截止日期。',
  };
  return map[role] || map.drafter;
}

function buildRegionInstruction(region: string): string {
  if (!region) return '';
  return `【地域限定：${region}】分析时请重点关注该地区的地方性政策法规（如${region}涉农资金管理办法、项目验收标准等），结合该地区实际情况给出针对性建议。`;
}

function buildDomainInstruction(domain: string): string {
  if (!domain) return '';
  return `【领域限定：${domain}】分析时请重点关注该领域的专业政策要求、技术标准和行业规范，引用相关政策条文时优先引用该领域的专项政策。`;
}

// ─────────────────────────────────────────────
// 场景B：单文件解析 Prompt（结构化要素表）
// ─────────────────────────────────────────────
function buildSystemPromptB(): string {
  return `你是一个专业的农业农村政策文件解析专家，熟悉政府公文格式和涉农政策体系。
你的任务是对提交的政策文件进行结构化解析，提取14个核心要素，输出要素表JSON格式。

输出格式要求（严格按照此JSON格式，不要添加其他内容）：
{
  "parseMode": "single",
  "docElements": {
    "title": "文件标题（完整）",
    "docNumber": "发文字号（如 XX〔2024〕1号，无则填null）",
    "issuer": "发文机关",
    "date": "成文日期（YYYY-MM-DD格式，无则null）",
    "recipient": "主送机关（收文单位）",
    "policyType": "文件类型（通知/意见/办法/规定/方案/其他）",
    "policyLevel": "政策层级（中央/省级/市级/县级/乡镇级）",
    "domain": "政策领域（如：高标准农田/补贴管理/人居环境/产业振兴/防返贫/其他）",
    "targetObject": "政策对象（政策适用的主体，如：各乡镇农业主管部门、农户等）",
    "coreObjectives": ["核心目标1", "核心目标2"],
    "keyRequirements": ["关键要求1（带条文编号）", "关键要求2"],
    "fundInfo": {
      "hasFund": true,
      "totalAmount": "总资金金额（如：500万元，无则null）",
      "fundSource": "资金来源（如：省级财政补助、中央转移支付等）",
      "fundUsage": ["资金用途1", "资金用途2"]
    },
    "timeline": [
      { "event": "事项名称", "deadline": "截止日期或时间段" }
    ],
    "attachments": ["附件1名称", "附件2名称"],
    "summary": "一段话精要概述（不超过150字，提炼政策核心要义）"
  },
  "parseNotes": "解析备注（如文件为扫描件/内容不完整等情况说明）"
}`;
}

// ─────────────────────────────────────────────
// 场景专属指令：A/C/D/E 各自的输出重点真实不同，不再共用一套通用指令
// ─────────────────────────────────────────────
function buildSceneInstruction(scene: string): string {
  const map: Record<string, string> = {
    A: '【场景：一致性校验】逐条比对上级政策与下级执行文件。deviations 中的每一条都必须同时引用「上位依据」与「下级对应表述」，明确指出传导偏差；不得把两份文件各自的问题混为一谈。summary 需给出总体一致性判断。',
    C: '【场景：合规预审】重点检查资金用途、拨付程序、受益对象、验收标准、横向协同与机制完整性。deviations 按「程序合规偏差 / 资金用途偏差 / 对象范围偏差」归类，suggestions 给出可执行的补正措施。',
    D: '【场景：执行清单】把政策要求转化为基层可直接照做的明白纸。actionList 是本次输出的核心，必须逐条写明「做什么、谁负责、何时完成、验收标准」，不得只写原则性表述；deviations 用于指出政策本身责任不清或时限缺失之处。',
    E: '【场景：决策简报】面向领导的一页纸决策参考。decisionBrief 是本次输出的核心：background 简明、issues 只列关键风险、recommendations 给出明确倾向性建议、risks 标注后果；summary 控制在 150 字内。',
  };
  return map[scene] || '';
}

// 辅助技能指引：把用户在「技能」入口选择的技能提示词真实追加到分析指令
function buildAuxSkillInstruction(params: Record<string, unknown>, scene = 'A'): string {
  const id = params.auxSkillId as string | undefined;
  if (id) {
    const skill = skillService.getSkillForChat(id);
    if (!skill) return '\n【辅助技能】所选技能未找到或未启用，本次分析不使用额外技能指引。';
    const text = skill.systemPrompt || skill.mdContent || skill.description || '';
    return text ? `\n【辅助技能指引（用户选择）】\n${text}` : '';
  }
  // 未显式选择技能时，按场景绑定加载默认技能（skills_scenes 不再是死数据）
  const candidates = skillService.getSkillsForScene(`policy_${scene}`);
  const picked = candidates.find((x) => x.isDefault) || candidates[0];
  const skill = picked ? skillService.getSkillForChat(picked.skill.id) : null;
  const text = skill?.systemPrompt || skill?.mdContent || skill?.description || '';
  return text ? `\n【场景默认技能：${skill?.name || ''}】\n${text}` : '';
}

// ─────────────────────────────────────────────
// 构建分析 Prompt（场景A/C/D/E）
// ─────────────────────────────────────────────
function buildSystemPrompt(params: Record<string, unknown>, scene = 'A'): string {
  const roleInstr = buildRoleInstruction((params.role as string) || 'drafter');
  const regionInstr = buildRegionInstruction((params.region as string) || '');
  const domainInstr = buildDomainInstruction((params.domain as string) || '');
  const sceneInstr = buildSceneInstruction(scene);
  const auxInstr = buildAuxSkillInstruction(params, scene);

  return `你是一个专业的农业农村政策合规审查专家，熟悉中央和地方涉农政策法规。
你的任务是对提交的文件进行政策合规性分析，输出结构化JSON格式的分析结果。

${roleInstr}
${regionInstr}
${domainInstr}
${sceneInstr}
${auxInstr}

输出格式要求（严格按照此JSON格式，不要添加其他内容）：
{
  "riskLevel": "high|medium|low",
  "riskScore": 0-100的整数,
  "summary": "一段话总结",
  "deviations": [
    {
      "id": "唯一id",
      "type": "资金用途偏差|执行标准偏差|对象范围偏差|程序合规偏差|时间节点偏差|其他偏差",
      "severity": "critical|warning|info",
      "location": "具体位置",
      "description": "偏差描述",
      "policyBasis": "政策依据",
      "suggestedFix": "建议修改方案"
    }
  ],
  "suggestions": [
    { "id": "唯一id", "category": "类别", "content": "建议内容", "priority": 1 }
  ],
  "actionList": [
    { "id": "唯一id", "content": "行动项", "responsible": "责任单位", "deadline": "YYYY-MM-DD", "status": "pending" }
  ],
  "decisionBrief": {
    "title": "简报标题",
    "background": "背景说明",
    "issues": ["问题1", "问题2"],
    "recommendations": ["建议1", "建议2"],
    "risks": ["风险1", "风险2"]
  }
}`;
}

function buildUserPrompt(
  scene: string,
  fileName: string,
  fileContent: string,
  knowledgeContext: string,
  params: Record<string, unknown>
): string {
  const sceneNames: Record<string, string> = {
    A: '一致性校验（上级政策 vs 下级执行文件）',
    B: '单文件解析（输出14维度要素表）',
    C: '合规预审（含横向协同和机制完整性）',
    D: '执行清单生成（基层执行明白纸）',
    E: '决策简报（一页纸简报）',
    F: '材料撰写辅助',
    G: '数据管理',
  };

  return `## 分析任务
- 场景：${sceneNames[scene] || scene}
- 文件名：${fileName}
- 角色视角：${params.role || '起草人'}
- 适用地区：${params.region || '未指定'}
- 业务领域：${params.domain || '未指定'}
${params.extraPrompt ? `\n## 附加要求\n${params.extraPrompt}` : ''}
## 知识库上下文
${knowledgeContext || '（未加载知识库）'}

## 文件内容
${fileContent}

请严格按照JSON格式输出分析结果，不要输出JSON以外的任何内容。`;
}

// ─────────────────────────────────────────────
// 无模型配置时返回明确错误，避免“示例结果”被误当作真实结论
function buildNoModelError(fileName: string) {
  return {
    errorCode: 'MODEL_NOT_CONFIGURED',
    message: '文件《' + fileName + '》未执行真实分析：未配置AI模型。请在设置中配置并启用模型后重试。',
  };
}

// ─────────────────────────────────────────────
// 获取模型配置（从请求参数传入）
// ─────────────────────────────────────────────
function getModelConfig(params: Record<string, unknown>): LLMConfig | null {
  // 统一口径：本地端点模型无需 apiKey，云端必须提供；详见 utils/modelConfig.ts
  return buildLLMConfig(params) as LLMConfig | null;
}

// ─────────────────────────────────────────────
// 任务列表（历史记录权威数据源）
// 返回全部任务，轻量字段；result 体积大，列表阶段不返回，按需单查
// ─────────────────────────────────────────────
router.get('/', (_req, res) => {
  interface TaskRow { id: string; fileName: string; scene: string; taskType: string; status: string; progress: number; createdBy: string | null; createdAt: string; error: string | null }
  // 排除基准文件产生的内部任务（scene 以 _baseline 结尾），它们只是 A/C 比对的上级文件载体，
  // 不应作为「任务记录」出现在侧栏；修复前会显示成无结果的僵尸任务。
  const rows = db.prepare(
    "SELECT id, fileName, scene, taskType, status, progress, createdBy, createdAt, error FROM tasks WHERE scene NOT LIKE '%_baseline' ORDER BY createdAt DESC, rowid DESC LIMIT 500"
  ).all() as TaskRow[];
  res.json(rows.map((t) => ({
    id: t.id,
    taskType: t.taskType || 'policy',
    fileName: t.fileName,
    scene: t.scene,
    status: t.status,
    progress: t.progress,
    createdBy: t.createdBy || '',
    createdAt: t.createdAt,
    error: t.error || null,
  })));
});

// ─────────────────────────────────────────────
// 任务删除（同时清理上传文件）
// ─────────────────────────────────────────────
router.delete('/:taskId', (req, res) => {
  const task = db.prepare('SELECT id, filePath FROM tasks WHERE id = ?').get(req.params.taskId) as { id: string; filePath?: string } | undefined;
  if (!task) {
    res.status(404).json({ error: '任务不存在' });
    return;
  }
  // 清理上传的源文件（链式分析临时文件已在分析后删除）
  if (task.filePath) {
    try {
      const fp = resolveFilePath(task.filePath);
      if (fs.existsSync(fp)) fs.unlinkSync(fp);
    } catch { /* 关联文件或表可能已不存在，主流程继续 */ }
  }
  db.prepare('DELETE FROM tasks WHERE id = ?').run(req.params.taskId);
  // 级联：同步删除该任务关联的时间节点
  try { db.prepare('DELETE FROM deadlines WHERE taskId = ?').run(req.params.taskId); } catch { /* 时间节点表可能尚未创建，不影响任务删除 */ }
  res.json({ success: true });
});

// ─────────────────────────────────────────────
// 无效任务批量清理：一键清除 uploaded/error/analyzing 卡死等无结果记录
// POST /api/tasks/cleanup-invalid  body: { statuses?: string[] }  默认 ['uploaded','idle']
// ─────────────────────────────────────────────
router.post('/cleanup-invalid', (req, res) => {
  const body = req.body as { statuses?: string[] };
  // 只允许清理「无交付结果」的中间态，禁止前端借该接口删除 completed 等有效任务
  const CLEANABLE_STATUSES = new Set(['uploaded', 'idle', 'error', 'analyzing', 'failed']);
  const requested = Array.isArray(body.statuses) && body.statuses.length > 0
    ? body.statuses.filter((s) => typeof s === 'string').slice(0, 10)
    : ['uploaded', 'idle'];
  const invalid = requested.filter((s) => !CLEANABLE_STATUSES.has(s));
  if (invalid.length > 0) {
    res.status(400).json({ error: `不允许清理以下状态：${invalid.join(', ')}` });
    return;
  }
  const statuses = requested;
  let removed = 0;
  const rows = db.prepare(
    `SELECT id, filePath FROM tasks WHERE status IN (${statuses.map(() => '?').join(',')})`
  ).all(...statuses) as Array<{ id: string; filePath?: string }>;
  for (const t of rows) {
    if (t.filePath) {
      try {
        const fp = resolveFilePath(t.filePath);
        if (fs.existsSync(fp)) fs.unlinkSync(fp);
      } catch { /* 关联文件或表可能已不存在，主流程继续 */ }
    }
    db.prepare('DELETE FROM tasks WHERE id = ?').run(t.id);
    try { db.prepare('DELETE FROM deadlines WHERE taskId = ?').run(t.id); } catch { /* 时间节点表可能尚未创建，不影响任务删除 */ }
    removed++;
  }
  res.json({ removed, statuses });
});

// ─────────────────────────────────────────────
// 任务归档：chain / material 等前端产生的任务结果落库
// 幂等：同 id 覆盖更新
// ─────────────────────────────────────────────
router.post('/archive', (req, res) => {
  const { task } = req.body as {
    task: {
      id?: string;
      taskType?: string;
      fileName?: string;
      scene?: string;
      status?: string;
      progress?: number;
      createdBy?: string;
      chainData?: unknown;
      content?: string;
      messages?: unknown[];
      createdAt?: string;
    };
  };
  if (!task?.id || !task.fileName) {
    res.status(400).json({ error: '缺少任务 id 或 fileName' });
    return;
  }
  const taskType = task.taskType === 'chain' || task.taskType === 'material' ? task.taskType : 'policy';
  const extraData = JSON.stringify({
    chainData: task.chainData ?? null,
    content: task.content || '',
    messages: task.messages || [],
  });

  const exists = db.prepare('SELECT id FROM tasks WHERE id = ?').get(task.id);
  if (exists) {
    db.prepare('UPDATE tasks SET fileName = ?, scene = ?, taskType = ?, status = ?, progress = ?, createdBy = ?, extraData = ? WHERE id = ?')
      .run(task.fileName, task.scene || '', taskType, task.status || 'completed', task.progress ?? 100, task.createdBy || '', extraData, task.id);
  } else {
    db.prepare('INSERT INTO tasks (id, fileName, scene, taskType, status, progress, createdBy, extraData, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(task.id, task.fileName, task.scene || '', taskType, task.status || 'completed', task.progress ?? 100, task.createdBy || '', extraData, task.createdAt || new Date().toISOString());
  }
  res.json({ success: true, id: task.id });
});

// ── 任务重命名：只改 fileName，不触碰 result/extraData，避免覆盖分析或材料正文 ──
router.patch('/:id/rename', (req, res) => {
  const name = String((req.body as { fileName?: unknown })?.fileName ?? '').trim().slice(0, 200);
  if (!name) { res.status(400).json({ error: '名称不能为空' }); return; }
  const r = db.prepare('UPDATE tasks SET fileName = ? WHERE id = ?').run(name, req.params.id);
  if (r.changes === 0) { res.status(404).json({ error: '任务不存在' }); return; }
  const op = operatorFromReq(req);
  writeAudit({ userId: op?.userId, action: 'task_rename', detail: `重命名任务：${name}` });
  res.json({ success: true, fileName: name });
});

// ─────────────────────────────────────────────
// 主分析接口
// ─────────────────────────────────────────────
/** 抽出的政策分析执行体：主接口与 retry 共用 */
async function runPolicyAnalysis(taskId: string, params: Record<string, unknown>): Promise<void> {
  // 错误信息用真实文件名，不用任务 ID 冒充
  const fileNameForError = (db.prepare('SELECT fileName FROM tasks WHERE id = ?').get(taskId) as { fileName: string } | undefined)?.fileName || '未知文件';
  try {
    db.prepare('UPDATE tasks SET progress = ? WHERE id = ?').run(40, taskId);

    const task = db.prepare('SELECT fileName, scene, filePath FROM tasks WHERE id = ?').get(taskId) as {
      fileName: string; scene: string; filePath?: string;
    } | undefined;
    if (!task) throw new Error('TASK_NOT_FOUND');

    // 读取并解析文件内容（PDF/Word/TXT/MD 通用）
    let fileContent = '';
    let fileMetaSummary = '';
    let parseErrorMessage = '';
    if (task.filePath) {
      try {
        // resolveFilePath 兼容：绝对路径 / 旧相对路径 "uploads/xxx"
        const fullPath = resolveFilePath(task.filePath);
        if (!fs.existsSync(fullPath)) throw new Error('上传文件不存在，请重新上传');
        const parsed = await parseFile(fullPath);
        fileContent = parsed.text;
        const m = parsed.metadata;
        const parts: string[] = [];
        if (m.docNumber) parts.push(`发文字号：${m.docNumber}`);
        if (m.issuer) parts.push(`发文机关：${m.issuer}`);
        if (m.date) parts.push(`成文日期：${m.date}`);
        if (m.pageCount) parts.push(`页数：${m.pageCount}`);
        parts.push(`字数：${m.wordCount}`);
        fileMetaSummary = parts.join('  |  ');
      } catch (e) {
        parseErrorMessage = e instanceof Error ? e.message : String(e);
        fileContent = '';
      }
    }

    // 真实性红线：正文为空/解析失败时绝不能把文件名交给模型「推断」，那会产出编造结论
    if (!fileContent.trim()) {
      const reason = parseErrorMessage || '未获取到待分析文件内容（文件为空、损坏或解析失败）';
      db.prepare('UPDATE tasks SET status = ?, progress = ?, error = ? WHERE id = ?')
        .run('error', 0, reason, taskId);
      console.warn('[Analyze] 任务正文为空，终止分析：', taskId, reason);
      return;
    }

    // 同样处理基准文件（场景A/C/D/E 可能传入 baselineTaskId）
    let baselineContent = '';
    const baselineTaskId = params.baselineTaskId as string | undefined;
    if (baselineTaskId) {
      const baseTask = db.prepare('SELECT filePath FROM tasks WHERE id = ?').get(baselineTaskId) as { filePath?: string } | undefined;
      if (baseTask?.filePath) {
        try {
          const bp = resolveFilePath(baseTask.filePath);
          if (fs.existsSync(bp)) {
            const parsed = await parseFile(bp);
            baselineContent = parsed.text;
          }
        } catch { /* skip */ }
      }
    }

    db.prepare('UPDATE tasks SET progress = ? WHERE id = ?').run(60, taskId);

    const modelConfig = getModelConfig(params);
    let result;

    if (modelConfig) {
      // 真实 LLM 分析（云端需 Key，本地端点由 buildLLMConfig 放行）
      const knowledgeContext = buildKnowledgeContext(params);
      // 组合文件内容（含基准文件）
      const enrichedContent = [
        fileMetaSummary ? `【文件要素】${fileMetaSummary}` : '',
        baselineContent ? `【基准文件内容】\n${baselineContent}\n\n【待分析文件内容】\n${fileContent}` : fileContent,
      ].filter(Boolean).join('\n\n');

      const knowledgeWithWeb = knowledgeContext;

      db.prepare('UPDATE tasks SET progress = ? WHERE id = ?').run(70, taskId);

      let raw: string;

      if (task.scene === 'B') {
        // 场景B：单文件解析 → 结构化要素表。
        // 修复前 B 分支完全丢弃 role/region/domain/extraPrompt/knowledgeContext/技能，这里全部注入。
        const extraInstr = [
          buildRoleInstruction((params.role as string) || 'drafter'),
          buildRegionInstruction((params.region as string) || ''),
          buildDomainInstruction((params.domain as string) || ''),
          buildAuxSkillInstruction(params, 'B'),
        ].filter(Boolean).join('\n');
        const bSystem = `${buildSystemPromptB()}\n\n【本次解析的补充约束（不改变输出JSON结构）】\n${extraInstr}`;
        const bUser = [
          `请解析以下政策文件，提取全部结构化要素：`,
          `文件名：${task.fileName}`,
          params.extraPrompt ? `\n【补充说明／重点关注】\n${String(params.extraPrompt)}` : '',
          knowledgeWithWeb ? `\n【知识库与联网参考】\n${knowledgeWithWeb}` : '',
          `\n【文件内容】\n${enrichedContent}`,
        ].filter(Boolean).join('\n');
        raw = await callLLM(modelConfig, [
          { role: 'system', content: bSystem },
          { role: 'user', content: bUser },
        ], 0.2, 3000);
      } else {
        // 场景A/C/D/E：合规分析，场景专属指令生效
        const userPrompt = buildUserPrompt(task.scene, task.fileName, enrichedContent, knowledgeWithWeb, params);
        raw = await callLLM(
          modelConfig,
          [
            { role: 'system', content: buildSystemPrompt(params, task.scene) },
            { role: 'user', content: userPrompt },
          ],
          0.3,
          4000
        );
      }

      db.prepare('UPDATE tasks SET progress = ? WHERE id = ?').run(90, taskId);

      // 解析 JSON：本地/小模型常在输出前后夹带说明文字、markdown 代码块或尾随逗号。
      // 提取最外层完整 JSON 对象并做有限度容错，仍解析不了才判失败（不编造结果）。
      const parseModelJson = (rawText: string): unknown => {
        let s = rawText.trim();
        const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
        if (fence) s = fence[1].trim();
        const first = s.indexOf('{');
        const last = s.lastIndexOf('}');
        if (first === -1 || last === -1 || last <= first) throw new Error('NO_JSON_OBJECT');
        s = s.slice(first, last + 1);
        try {
          return JSON.parse(s);
        } catch {
          // 容忍尾随逗号与单引号（小模型偶发），失败即抛出
          const relaxed = s.replace(/,\s*([}\]])/g, '$1');
          return JSON.parse(relaxed);
        }
      };

      try {
        result = parseModelJson(raw) as Record<string, unknown>;
        if (task.scene === 'B') {
          // 场景B结果：补全必要字段
          if (!result.docElements) result.docElements = {};
          if (!result.parseMode) result.parseMode = 'single';
        } else {
          // 仅补全「列表型容器」为真实空数组（空列表是合法结果，前端按空态渲染）；
          // 不构造 decisionBrief 空壳——模型未产出简报就是未产出，缺失即缺失，不冒充结论。
          if (!Array.isArray(result.deviations)) result.deviations = [];
          if (!Array.isArray(result.suggestions)) result.suggestions = [];
          if (!Array.isArray(result.actionList)) result.actionList = [];
        }
      } catch (parseErr) {
        console.warn('[Analyze] 模型输出无法解析为JSON', { taskId, reason: parseErr instanceof Error ? parseErr.message : String(parseErr), rawHead: raw.slice(0, 300) });
        throw new Error('RESULT_PARSE_FAILED');
      }
    } else {
      throw new Error('MODEL_NOT_CONFIGURED');
    }

    db.prepare('UPDATE tasks SET status = ?, progress = ?, result = ? WHERE id = ?').run(
      'completed',
      100,
      JSON.stringify(result),
      taskId
    );

  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const noModel = message === 'MODEL_NOT_CONFIGURED';
    const parseFailed = message === 'RESULT_PARSE_FAILED';
    const errPayload = noModel
      ? buildNoModelError(fileNameForError)
      : parseFailed
        ? { errorCode: 'RESULT_PARSE_FAILED', message: '模型返回内容解析失败，请重试或更换模型。' }
        : { errorCode: 'ANALYZE_RUNTIME_ERROR', message };

    // result 列只存真实分析结果；错误信息单独放 error 列。
    // 之前把 errPayload 写进 result，导致详情页把「错误提示」当成分析正文渲染（真实性红线）。
    db.prepare('UPDATE tasks SET status = ?, progress = ?, error = ?, result = NULL WHERE id = ?').run(
      'error',
      100,
      errPayload.message,
      taskId
    );
  }
}

// ─────────────────────────────────────────────
// 主分析接口
// ─────────────────────────────────────────────
router.post('/', async (req, res) => {
  const { taskId, params } = req.body as {
    taskId: string;
    params: Record<string, unknown>;
  };

  db.prepare('UPDATE tasks SET status = ?, progress = ? WHERE id = ?').run('analyzing', 20, taskId);

  const task = db.prepare('SELECT fileName FROM tasks WHERE id = ?').get(taskId) as { fileName: string } | undefined;

  if (!task) {
    res.status(404).json({ error: 'Task not found' });
    return;
  }

  // 保存本次分析的「参数快照」到 extraData（不含 apiKey 等密钥字段、不含大体积知识库全文），
  // 供「重新分析」恢复 role/region/domain/extraPrompt/kbRefs/baselineTaskId/auxSkillId。
  // 修复前重跑只回传模型三字段，A/C 一致性校验退化为单文件分析。
  try {
    const snap: Record<string, unknown> = { ...params };
    delete snap.apiKey; delete snap.policyDocs; delete snap.localKnowledges; delete snap.workDatas;
    const prev = db.prepare('SELECT extraData FROM tasks WHERE id = ?').get(taskId) as { extraData: string | null } | undefined;
    let extra: Record<string, unknown> = {};
    try { extra = prev?.extraData ? JSON.parse(prev.extraData) as Record<string, unknown> : {}; } catch { /* 旧数据损坏则重建 */ }
    extra.analysisParams = snap;
    // AI 生成标识与模型溯源：政务合规要求能回答「这份结果由哪个模型、何时生成」
    extra.aiGenerated = true;
    extra.model = typeof params.model === 'string' ? params.model : '';
    extra.generatedAt = new Date().toISOString();
    db.prepare('UPDATE tasks SET extraData = ? WHERE id = ?').run(JSON.stringify(extra), taskId);
  } catch (e) { console.warn('[Analyze] 参数快照保存失败', e); }

  // 异步执行分析
  runPolicyAnalysis(taskId, params);

  const operator = operatorFromReq(req);
  writeAudit({ userId: operator?.userId, action: 'analysis_run',
    detail: `发起政策分析：${task.fileName}`, paramsSnapshot: { taskId, model: params.model } });
  res.json({ success: true, taskId });
});

// ─────────────────────────────────────────────
// 查询任务状态
// ─────────────────────────────────────────────
// ─────────────────────────────────────────────
// 任务详情（含 result 与 extraData）：点击侧边栏历史记录时按需加载
// ─────────────────────────────────────────────
router.get('/:taskId/detail', (req, res) => {
  const task = db.prepare('SELECT * FROM tasks WHERE id = ?').get(req.params.taskId) as {
    id: string; fileName: string; scene: string; taskType: string; status: string;
    result: string | null; extraData: string | null; createdAt: string;
  } | undefined;

  if (!task) {
    res.status(404).json({ error: '任务不存在' });
    return;
  }

  let parsedResult: unknown = null;
  try { parsedResult = task.result ? JSON.parse(task.result) : null; } catch { parsedResult = null; }

  let extra: { chainData?: unknown; content?: string; messages?: unknown[] } | null = null;
  try { extra = task.extraData ? JSON.parse(task.extraData) : null; } catch { extra = null; }

  res.json({
    id: task.id,
    taskType: task.taskType || 'policy',
    fileName: task.fileName,
    scene: task.scene,
    status: task.status,
    result: parsedResult,
    extraData: extra,
    createdAt: task.createdAt,
  });
});

router.get('/:taskId', (req, res) => {
  const task = db.prepare('SELECT * FROM tasks WHERE id = ?').get(req.params.taskId) as {
    id: string;
    status: string;
    progress: number;
    result: string | null;
    error: string | null;
  } | undefined;

  if (!task) {
    res.status(404).json({ error: 'Task not found' });
    return;
  }

  res.json({
    taskId: task.id,
    status: task.status,
    progress: task.progress,
    result: task.result ? JSON.parse(task.result) : null,
    error: task.error || null,
  });
});

// ─────────────────────────────────────────────
// 政策链分析（直接上传文件版）
// ─────────────────────────────────────────────

const chainStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOADS_DIR),
  filename: (_req, file, cb) => {
    cb(null, `chain-${Date.now()}-${uuidv4().slice(0, 8)}${fixedExt(file.originalname)}`);
  },
});
/** 链路类型 → 分析视角。只换前端标签不改提示词会变成假功能，这里真实注入。 */
const CHAIN_FOCUS: Record<string, { label: string; focus: string }> = {
  admin: { label: '行政层级传导', focus: '逐级转化中的指标缩水、执行变形、标准降低、要求缺失与程序简化' },
  fund: { label: '财政资金与项目穿透', focus: '资金额度、拨付时限、补助对象、绩效目标是否被截留、拆分或改变，项目单位责任是否明确' },
  dept: { label: '跨部门协同', focus: '职责边界、牵头与配合关系、联合事项有无遗漏或相互冲突、线索移送与信息共享是否闭环' },
  version: { label: '版本与效力沿革', focus: '新旧条款衔接、已废止或失效条款是否仍被引用、效力状态与施行日期是否一致' },
  feedback: { label: '整改反馈闭环', focus: '问题是否闭环、整改责任单位与时限是否明确、整改结果是否回写到制度或流程' },
  custom: { label: '自定义链路', focus: '按自定义环节名称判断前后衔接一致性与责任落点' },
};

const CHAIN_ALLOWED_EXT = new Set(['.pdf', '.doc', '.docx', '.txt', '.md']);
const CHAIN_MAX_FILE_BYTES = Number(process.env.MAX_FILE_BYTES || 30 * 1024 * 1024);
const chainUpload = multer({
  storage: chainStorage,
  limits: { fileSize: CHAIN_MAX_FILE_BYTES, files: 5 },
  fileFilter: (_req, file, cb) => {
    const ext = fixedExt(file.originalname);
    if (!CHAIN_ALLOWED_EXT.has(ext)) { cb(new Error(`不支持的文件类型：${ext}`)); return; }
    cb(null, true);
  },
});

router.post('/chain-files', (req, res, next) => {
  chainUpload.array('files', 5)(req, res, (err?: unknown) => {
    if (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(400).json({ error: `文件上传失败：${msg}` });
      return;
    }
    next();
  });
}, async (req, res) => {
  const files = req.files as Express.Multer.File[] | undefined;
  if (!files || files.length < 2) {
    res.status(400).json({ error: '政策链分析至少需要2个文件' });
    return;
  }

  let params: Record<string, unknown> = {};
  try { params = JSON.parse(req.body.params || '{}'); } catch { /* use empty */ }

  const modelConfig = getModelConfig(params);
  if (!modelConfig) {
    // 清理临时文件
    for (const f of files) fs.existsSync(f.path) && fs.unlinkSync(f.path);
    res.status(400).json({ error: '缺少模型配置（apiKey/apiEndpoint/model）' });
    return;
  }

  const chainType = String(req.body.chainType || 'admin');
  const chainView = CHAIN_FOCUS[chainType] || CHAIN_FOCUS.admin;

  // 层级标签（前端可传 levelNames，否则用默认）
  const levelNames: string[] = [];
  try {
    const raw = JSON.parse(req.body.levelNames || '[]');
    if (Array.isArray(raw)) levelNames.push(...raw);
  } catch { /* 关联文件或表可能已不存在，主流程继续 */ }

  try {
    const docs = await Promise.all(
      files.map(async (f, i) => {
        let text = '';
        if (fs.existsSync(f.path)) {
          const parsed = await parseFile(f.path);
          text = parsed.text;
        }
        const label = levelNames[i] || `第${i + 1}环`;
        return { name: fixFileName(f.originalname), content: text, label };
      })
    );

    const chainPrompt = docs
      .map((d, i) => `【第${i + 1}层（${d.label}）：${d.name}】\n${d.content.slice(0, 3000)}`)
      .join('\n\n---\n\n');

    const systemMsg = `你是一个专业的政务政策传导与合规分析专家。
本次链路类型：${chainView.label}；链路环节依次为：${levelNames.join(' → ') || '按文件顺序'}。
分析重点：${chainView.focus}。
你的任务是分析各环节文件之间的衔接一致性，识别转化过程中出现的偏差、缺失、扭曲与责任断点。
偏差的 type 必须贴合本次链路类型，不要机械套用「指标缩水」等纵向行政场景的分类。

输出严格JSON格式：
{
  "chainSummary": "总体传导情况概述",
  "riskLevel": "high|medium|low",
  "riskScore": 0-100,
  "transmissionGaps": [
    {
      "id": "gap1",
      "fromLevel": "上游环节名称（必须原样使用本次传入的环节名称，不要用文件名）",
      "toLevel": "下游环节名称（必须原样使用本次传入的环节名称，不要用文件名）",
      "type": "按本次链路类型自定的偏差类型，如 资金截留/时限延迟/职责重叠/条款失效/整改未闭环",
      "description": "偏差描述",
      "severity": "critical|warning|info",
      "policyBasis": "上位依据"
    }
  ],
  "alignedPoints": ["对齐良好的要点1"],
  "suggestions": [
    { "id": "s1", "level": "省级", "content": "建议内容", "priority": 1 }
  ],
  "actionList": [
    { "id": "a1", "content": "行动项", "responsible": "责任单位", "deadline": "YYYY-MM-DD", "status": "pending" }
  ]
}`;

    const raw = await callLLM(
      modelConfig,
      [
        { role: 'system', content: systemMsg },
        { role: 'user', content: `请按「${chainView.label}」视角分析以下${docs.length}个环节文件的传导一致性：\n\n${chainPrompt}` },
      ],
      0.3,
      4000
    );

    // 清理临时文件
    for (const f of files) fs.existsSync(f.path) && fs.unlinkSync(f.path);

    let jsonStr = raw.trim();
    const match = jsonStr.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
    if (match) jsonStr = match[1];
    const result = JSON.parse(jsonStr);
    res.json({ success: true, result });
  } catch (err) {
    for (const f of files) { try { if (fs.existsSync(f.path)) fs.unlinkSync(f.path); } catch { /* skip */ } }
    const message = err instanceof Error ? err.message : String(err);
    res.status(500).json({ error: `政策链分析失败：${message}` });
  }
});

// ─────────────────────────────────────────────
// 政策链深度追问（对某条偏差进行 AI 深度分析）
// ─────────────────────────────────────────────
router.post('/chain-drilldown', async (req, res) => {
  const { gap, levelNames, params, question } = req.body as {
    gap: {
      id: string;
      fromLevel: string;
      toLevel: string;
      type: string;
      description: string;
      severity: string;
      policyBasis?: string;
    };
    levelNames: string[];
    params: Record<string, unknown>;
    question?: string;
  };

  if (!gap) {
    res.status(400).json({ error: '缺少 gap 参数' });
    return;
  }

  const modelConfig = getModelConfig(params);
  if (!modelConfig) {
    res.status(400).json({ error: '缺少模型配置' });
    return;
  }

  const userQuestion = question || `请对这个传导偏差进行深度分析：为什么会出现这个问题？有哪些根本原因？应该如何系统性地解决？`;

  const systemMsg = `你是一名农业农村政策纵向传导合规专家，正在对一条传导偏差进行深度分析。
请从以下角度展开：
1. 根本原因分析（制度层面、执行层面、认知层面）
2. 典型案例参考（若有类似情况）
3. 整改路径建议（分短期和长期措施）
4. 风险预警（若不整改可能带来的后果）
输出使用 Markdown 格式，层次清晰，语言专业务实。`;

  const context = `传导偏差详情：
- 传导方向：${gap.fromLevel} → ${gap.toLevel}
- 偏差类型：${gap.type}
- 严重程度：${gap.severity === 'critical' ? '严重' : gap.severity === 'warning' ? '警告' : '提示'}
- 偏差描述：${gap.description}
${gap.policyBasis ? `- 上位政策依据：${gap.policyBasis}` : ''}
- 政策链层级：${levelNames.join(' → ')}`;

  try {
    const raw = await callLLM(
      modelConfig,
      [
        { role: 'system', content: systemMsg },
        { role: 'user', content: `${context}\n\n${userQuestion}` },
      ],
      0.4,
      3000
    );
    res.json({ success: true, analysis: raw.trim() });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    res.status(500).json({ error: `深度分析失败：${message}` });
  }
});

// ─────────────────────────────────────────────
// 政策链：一键生成正式报告（Markdown格式）
// ─────────────────────────────────────────────
router.post('/chain-report', async (req, res) => {
  const { result, levelNames, params } = req.body as {
    result: {
      chainSummary: string;
      riskLevel: string;
      riskScore: number;
      transmissionGaps: Array<{ fromLevel: string; toLevel: string; type: string; description: string; severity: string; policyBasis?: string }>;
      alignedPoints: string[];
      suggestions: Array<{ level: string; content: string; priority: number }>;
      actionList: Array<{ content: string; responsible: string; deadline: string; status: string }>;
    };
    levelNames: string[];
    params: Record<string, unknown>;
  };

  if (!result) {
    res.status(400).json({ error: '缺少分析结果' });
    return;
  }

  const modelConfig = getModelConfig(params);
  if (!modelConfig) {
    res.status(400).json({ error: '缺少模型配置' });
    return;
  }

  const riskLabel = result.riskLevel === 'high' ? '高风险' : result.riskLevel === 'medium' ? '中风险' : '低风险';
  const systemMsg = `你是一名政府政策分析报告撰写专家，请根据提供的政策链传导分析数据，撰写一份正式的政策链传导合规分析报告。
报告结构要求：
1. 报告摘要（1页，可独立存在）
2. 政策链传导总体评价
3. 传导偏差详细分析（按严重程度分类）
4. 传导一致性良好事项
5. 整改建议（按优先级排序）
6. 行动计划
7. 结论
语言风格：政府公文风格，严谨专业，数据支撑，逻辑清晰。
输出 Markdown 格式，要有标题层级（# ## ###），关键数据加粗。`;

  const dataContext = `
政策链层级：${levelNames.join(' → ')}
风险评级：${riskLabel}（${result.riskScore}分）
传导总结：${result.chainSummary}

传导偏差（${result.transmissionGaps.length}处）：
${result.transmissionGaps.map((g, i) => `${i + 1}. [${g.severity}] ${g.fromLevel}→${g.toLevel}：${g.description}（偏差类型：${g.type}）${g.policyBasis ? `\n   上位依据：${g.policyBasis}` : ''}`).join('\n')}

传导一致项（${result.alignedPoints.length}项）：
${result.alignedPoints.map((p, i) => `${i + 1}. ${p}`).join('\n')}

整改建议（${result.suggestions.length}条）：
${result.suggestions.sort((a, b) => a.priority - b.priority).map((s, i) => `优先级${i + 1}. [${s.level}] ${s.content}`).join('\n')}

行动计划（${result.actionList.length}项）：
${result.actionList.map((a, i) => `${i + 1}. ${a.content}（责任：${a.responsible}，截止：${a.deadline}）`).join('\n')}`;

  try {
    const raw = await callLLM(
      modelConfig,
      [
        { role: 'system', content: systemMsg },
        { role: 'user', content: `请根据以下数据撰写政策链传导合规分析报告：\n\n${dataContext}` },
      ],
      0.3,
      5000
    );
    res.json({ success: true, report: raw.trim() });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    res.status(500).json({ error: `报告生成失败：${message}` });
  }
});

// ─────────────────────────────────────────────
// 批量创建分析任务（B-2）
// ─────────────────────────────────────────────
router.post('/batch', (req, res) => {
  const { taskIds, scene } = req.body as { taskIds: string[]; scene?: string };
  if (!Array.isArray(taskIds) || taskIds.length === 0) {
    res.status(400).json({ error: '缺少 taskIds 数组' });
    return;
  }
  const updated: string[] = [];
  for (const id of taskIds) {
    const task = db.prepare('SELECT id, status FROM tasks WHERE id = ?').get(id) as { id: string; status: string } | undefined;
    if (!task) continue;
    if (task.status === 'analyzing') continue;
    const updates: Record<string, unknown> = { status: 'idle', progress: 0, error: null };
    if (scene) updates.scene = scene;
    const setClauses = Object.keys(updates).map((k) => `${k} = ?`).join(', ');
    db.prepare(`UPDATE tasks SET ${setClauses} WHERE id = ?`).run(...Object.values(updates), id);
    updated.push(id);
  }
  res.json({ success: true, queued: updated.length, taskIds: updated });
});

// ─────────────────────────────────────────────
// 重新分析单个任务（服务端真实重跑）
// 复用主分析逻辑：读取任务行存的模型配置与知识库参数快照
// ─────────────────────────────────────────────
router.post('/:taskId/retry', async (req, res) => {
  const { params } = req.body as { params?: Record<string, unknown> };
  const taskId = req.params.taskId;

  const task = db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId) as
    | { id: string; fileName: string; scene: string; taskType: string; filePath?: string; extraData?: string }
    | undefined;
  if (!task) {
    res.status(404).json({ error: '任务不存在' });
    return;
  }
  if (task.taskType && task.taskType !== 'policy') {
    res.status(400).json({ error: '仅政策分析任务支持重跑（材料/政策链任务请在对应页面重新生成）' });
    return;
  }

  // 恢复原始分析参数快照，再用本次请求里的模型配置覆盖（模型可能已切换）
  let restored: Record<string, unknown> = {};
  try {
    const raw = task.extraData ? JSON.parse(task.extraData) as Record<string, unknown> : {};
    const snap = raw.analysisParams;
    if (snap && typeof snap === 'object' && !Array.isArray(snap)) restored = snap as Record<string, unknown>;
  } catch { /* 无快照时用本次参数 */ }
  const mergedParams: Record<string, unknown> = { ...restored, ...(params || {}) };

  const modelConfig = getModelConfig(mergedParams);
  if (!modelConfig) {
    res.status(400).json({ error: '未配置模型，无法重跑。请先在系统设置中配置并启用模型。' });
    return;
  }

  // 复用主分析接口的完整流程：直接调用内部逻辑
  db.prepare('UPDATE tasks SET status = ?, progress = ?, error = ? WHERE id = ?').run('analyzing', 20, null, taskId);
  runPolicyAnalysis(taskId, mergedParams).catch((e) => { console.warn('[Analyze] 重跑执行体异常', e); });
  res.json({ success: true, taskId });
});

// ─────────────────────────────────────────────
// HTML 分析报告导出（B-3）
// ─────────────────────────────────────────────
router.get('/:taskId/export-report', (req, res) => {
  const task = db.prepare('SELECT * FROM tasks WHERE id = ?').get(req.params.taskId) as {
    id: string; fileName: string; scene: string; status: string; result: string | null; createdAt: string;
  } | undefined;

  if (!task) { res.status(404).json({ error: '任务不存在' }); return; }
  const exportOperator = operatorFromReq(req);
  writeAudit({ userId: exportOperator?.userId, action: 'export_report', detail: `导出分析报告：${task.fileName}` });
  if (task.status !== 'completed' || !task.result) {
    res.status(400).json({ error: '任务尚未完成或无结果' });
    return;
  }

  let result: Record<string, unknown> = {};
  try { result = JSON.parse(task.result); } catch (e) {
    res.status(500).json({ error: '分析结果解析失败，无法导出报告', detail: String(e) });
    return;
  }

  // 所有插入 HTML 的动态值必须转义，避免存储型 XSS
  const esc = (v: unknown): string => String(v ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

  const sceneNames: Record<string, string> = {
    A: '一致性校验', B: '单文件解析', C: '合规预审', D: '执行清单', E: '决策简报',
  };
  const sceneName = esc(sceneNames[task.scene] || task.scene);
  const riskLevel = (result.riskLevel as string) || '-';
  const riskScore = result.riskScore !== undefined ? String(result.riskScore) : '-';
  const summary = (result.summary as string) || '';
  // 真实结构：deviations 为对象数组（location/suggestedFix），suggestions 为对象数组（category/content）
  const deviations = (Array.isArray(result.deviations) ? result.deviations : []) as Array<Record<string, unknown>>;
  const suggestions = (Array.isArray(result.suggestions) ? result.suggestions : []) as Array<Record<string, unknown> | string>;

  const riskColor = riskLevel === 'critical' ? '#dc2626' : riskLevel === 'high' ? '#ea580c' : riskLevel === 'medium' ? '#d97706' : '#16a34a';

  const deviationRows = deviations.map((d) => {
    const severity = String(d.severity || 'info');
    const sevClass = ['critical', 'warning', 'info'].includes(severity) ? severity : 'info';
    const sevLabel = severity === 'critical' ? '严重' : severity === 'warning' ? '警告' : '提示';
    const location = d.location ?? d.field ?? '-';
    const fix = d.suggestedFix ?? d.suggestion ?? '-';
    return `
    <tr>
      <td class="sev ${sevClass}">${sevLabel}</td>
      <td>${esc(location)}</td>
      <td>${esc(d.description ?? '-')}${d.policyBasis ? `<br/><small>依据：${esc(d.policyBasis)}</small>` : ''}</td>
      <td>${esc(fix)}</td>
    </tr>`;
  }).join('');

  const suggestionList = suggestions.map((raw, i) => {
    const s = typeof raw === 'string' ? raw : `${(raw.category as string) || ''}${(raw.category as string) ? '：' : ''}${(raw.content as string) || ''}`;
    return `<li>${esc(s)}</li>`;
  }).join('');

  const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<title>政策分析报告 - ${esc(task.fileName)}</title>
<style>
  body { font-family: "仿宋", "SimSun", serif; background: #f9fafb; color: #1f2937; margin: 0; padding: 40px; }
  .header { background: linear-gradient(135deg, #14532d 0%, #166534 100%); color: white; padding: 32px; border-radius: 12px; margin-bottom: 24px; }
  .header h1 { margin: 0 0 8px; font-size: 22px; }
  .header p { margin: 0; font-size: 13px; opacity: 0.8; }
  .meta-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 16px; margin-bottom: 24px; }
  .meta-card { background: white; border: 1px solid #e5e7eb; border-radius: 8px; padding: 16px; text-align: center; }
  .meta-card .label { font-size: 11px; color: #6b7280; margin-bottom: 4px; }
  .meta-card .value { font-size: 20px; font-weight: bold; color: ${riskColor}; }
  .section { background: white; border: 1px solid #e5e7eb; border-radius: 8px; padding: 20px; margin-bottom: 16px; }
  .section h2 { font-size: 15px; margin: 0 0 12px; padding-bottom: 8px; border-bottom: 2px solid #f3f4f6; color: #111827; }
  .summary { line-height: 1.8; color: #374151; font-size: 14px; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th { background: #f9fafb; text-align: left; padding: 8px 12px; border: 1px solid #e5e7eb; font-weight: 600; }
  td { padding: 8px 12px; border: 1px solid #e5e7eb; vertical-align: top; }
  .sev.critical { color: #dc2626; font-weight: bold; }
  .sev.warning { color: #d97706; font-weight: bold; }
  .sev.info { color: #2563eb; }
  ul { margin: 0; padding-left: 20px; line-height: 2; color: #374151; font-size: 14px; }
  .footer { text-align: center; color: #9ca3af; font-size: 12px; margin-top: 32px; }
  @media print { body { background: white; padding: 0; } .header { border-radius: 0; } }
</style>
</head>
<body>
<div class="header">
  <h1>政策校准分析报告</h1>
  <p>文件：${esc(task.fileName)}　　场景：${sceneName}　　生成时间：${new Date().toLocaleString('zh-CN')}　　任务ID：${esc(task.id)}</p>
</div>
<div class="meta-grid">
  <div class="meta-card"><div class="label">风险等级</div><div class="value">${esc(riskLevel)}</div></div>
  <div class="meta-card"><div class="label">综合评分</div><div class="value">${esc(riskScore)}</div></div>
  <div class="meta-card"><div class="label">偏差总数</div><div class="value" style="color:#1f2937">${deviations.length}</div></div>
  <div class="meta-card"><div class="label">严重偏差</div><div class="value">${deviations.filter((d) => d.severity === 'critical').length}</div></div>
</div>
${summary ? `<div class="section"><h2>综合摘要</h2><div class="summary">${esc(summary)}</div></div>` : ''}
${deviations.length > 0 ? `<div class="section"><h2>偏差清单（共 ${deviations.length} 项）</h2>
<table><thead><tr><th width="60">级别</th><th width="120">字段/条款</th><th>问题描述</th><th>整改建议</th></tr></thead>
<tbody>${deviationRows}</tbody></table></div>` : ''}
${suggestions.length > 0 ? `<div class="section"><h2>整改建议</h2><ul>${suggestionList}</ul></div>` : ''}
<div class="footer">本报告由 PolicyBuddy 自动生成，AI 生成内容仅供参考，请核实重要信息</div>
</body></html>`;

  const filename = encodeURIComponent(`政策分析报告_${task.fileName}_${task.createdAt.slice(0, 10)}.html`);
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${filename}`);
  res.send(html);
});

// ─────────────────────────────────────────────
// 模型连通性测试接口
// ─────────────────────────────────────────────
router.post('/test-connection', async (req, res) => {
  const { apiEndpoint, apiKey, model } = req.body as LLMConfig;

  // 统一口径：本地端点无需 apiKey，云端必须提供
  if (!isModelUsable({ apiEndpoint, apiKey, model })) {
    res.status(400).json({ success: false, error: '缺少必要参数（云端模型需 API Key）' });
    return;
  }

  try {
    const reply = await callLLM(
      { apiEndpoint, apiKey, model },
      [
        { role: 'system', content: '你是一个AI助手。' },
        { role: 'user', content: '请回复"连接成功"三个字，不要其他内容。' },
      ],
      0.3,
      100,
      /localhost|127\.0\.0\.1/.test(apiEndpoint || '') ? 60_000 : 15_000
    );
    res.json({ success: true, reply: reply.trim().slice(0, 50) });
  } catch (err) {
    const raw = err instanceof Error ? err.message : String(err);
    const message = /aborted due to timeout|TimeoutError/i.test(raw)
      ? '模型响应超时（本地模型首次加载较慢，可稍后重试）'
      : /Failed to fetch|ECONNREFUSED|fetch failed/i.test(raw)
        ? '无法连接模型服务，请确认本地推理服务已启动且端口正确'
        : raw;
    res.status(200).json({ success: false, error: message });
  }
});

export default router;
