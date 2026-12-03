/**
 * 资金流向合规检测路由
 * 支持资金台账 CRUD + AI 合规检测 + 规则引擎二次校验
 */
import { Router } from 'express';
import db from '../db';
import { v4 as uuidv4 } from 'uuid';
import { callLLM, buildKnowledgeContext, type LLMConfig } from '../utils/llm';
import { buildLLMConfig } from '../utils/modelConfig';

const router = Router();

interface FundRecord {
  id: string;
  year: number;
  batch?: string;
  source: string;
  purpose: string;
  budgetAmount: number;
  allocatedAmount: number;
  usedAmount: number;
  balanceAmount: number;
  actualUsage?: string;
  complianceStatus: 'pending' | 'compliant' | 'partial' | 'violation';
  complianceIssues?: string;
  policyBasis?: string;
  region?: string;
  department?: string;
  note?: string;
  createdAt: string;
}

type RuleIssue = {
  type: string;
  description: string;
  severity: 'critical' | 'warning' | 'info';
  policyBasis: string;
};

function runRuleChecks(record: FundRecord): RuleIssue[] {
  const issues: RuleIssue[] = [];
  if (record.usedAmount < 0 || record.budgetAmount < 0 || record.allocatedAmount < 0) {
    issues.push({ type: '数据异常', description: '金额出现负值，疑似录入错误', severity: 'critical', policyBasis: '资金台账基本数据完整性要求' });
  }
  if (record.usedAmount > record.budgetAmount) {
    issues.push({ type: '超预算使用', description: `已用金额(${record.usedAmount})超过预算金额(${record.budgetAmount})`, severity: 'critical', policyBasis: '不得超预算支出' });
  }
  if (record.usedAmount > record.allocatedAmount && record.allocatedAmount > 0) {
    issues.push({ type: '超拨付使用', description: `已用金额(${record.usedAmount})超过拨付金额(${record.allocatedAmount})`, severity: 'critical', policyBasis: '资金使用不得突破拨付额度' });
  }
  const balanceRate = record.budgetAmount > 0 ? (record.balanceAmount / record.budgetAmount) : 0;
  if (balanceRate > 0.5) {
    issues.push({ type: '资金沉淀', description: `结余占比${Math.round(balanceRate * 100)}%，存在资金沉淀风险`, severity: 'warning', policyBasis: '提高财政资金使用效率要求' });
  }
  if (!record.policyBasis || !record.policyBasis.trim()) {
    issues.push({ type: '依据缺失', description: '未填写政策依据，无法完成完整合规审查', severity: 'warning', policyBasis: '资金使用需明确政策依据条款' });
  }
  return issues;
}

router.get('/', (_req, res) => {
  const rows = db.prepare('SELECT * FROM fund_records ORDER BY year DESC, createdAt DESC').all();
  res.json(rows);
});

/**
 * 余额计算：以「预算 - 已用」为基础，若拨付额 > 0 则取 min(预算-已用, 拨付-已用)
 * 防止"预算大、拨付小、已用完拨付"时余额虚高
 */
function calcBalance(budget: number, allocated: number, used: number): number {
  const balByBudget = budget - used;
  if (allocated > 0) {
    return Math.min(balByBudget, allocated - used);
  }
  return balByBudget;
}

router.post('/', (req, res) => {
  const { year, batch, source, purpose, budgetAmount, allocatedAmount, usedAmount, actualUsage, region, department, note, policyBasis } = req.body;
  if (!year || !source || !purpose || budgetAmount === undefined) {
    res.status(400).json({ error: '缺少必要字段（year/source/purpose/budgetAmount）' });
    return;
  }
  const id = uuidv4();
  const balance = calcBalance(budgetAmount || 0, allocatedAmount || 0, usedAmount || 0);
  db.prepare(`
    INSERT INTO fund_records (id, year, batch, source, purpose, budgetAmount, allocatedAmount, usedAmount, balanceAmount, actualUsage, region, department, note, policyBasis, createdAt)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, year, batch || null, source, purpose, budgetAmount, allocatedAmount || 0, usedAmount || 0, balance, actualUsage || null, region || null, department || null, note || null, policyBasis || null, new Date().toISOString());
  res.json({ id, success: true });
});

router.put('/:id', (req, res) => {
  const { year, batch, source, purpose, budgetAmount, allocatedAmount, usedAmount, actualUsage, region, department, note, policyBasis, complianceStatus, complianceIssues } = req.body;
  const balance = calcBalance(budgetAmount || 0, allocatedAmount || 0, usedAmount || 0);
  db.prepare(`
    UPDATE fund_records SET year=?, batch=?, source=?, purpose=?, budgetAmount=?, allocatedAmount=?, usedAmount=?, balanceAmount=?, actualUsage=?, region=?, department=?, note=?, policyBasis=?, complianceStatus=?, complianceIssues=? WHERE id=?
  `).run(year, batch || null, source, purpose, budgetAmount, allocatedAmount || 0, usedAmount || 0, balance, actualUsage || null, region || null, department || null, note || null, policyBasis || null, complianceStatus || 'pending', complianceIssues || null, req.params.id);
  res.json({ success: true });
});

router.delete('/:id', (req, res) => {
  db.prepare('DELETE FROM fund_records WHERE id = ?').run(req.params.id);
  res.json({ success: true });
});

router.get('/stats', (_req, res) => {
  const total = (db.prepare('SELECT SUM(budgetAmount) as s FROM fund_records').get() as { s: number | null }).s || 0;
  const used = (db.prepare('SELECT SUM(usedAmount) as s FROM fund_records').get() as { s: number | null }).s || 0;
  const violations = (db.prepare("SELECT COUNT(*) as c FROM fund_records WHERE complianceStatus = 'violation'").get() as { c: number }).c;
  const partial = (db.prepare("SELECT COUNT(*) as c FROM fund_records WHERE complianceStatus = 'partial'").get() as { c: number }).c;
  const compliant = (db.prepare("SELECT COUNT(*) as c FROM fund_records WHERE complianceStatus = 'compliant'").get() as { c: number }).c;
  const total_count = (db.prepare('SELECT COUNT(*) as c FROM fund_records').get() as { c: number }).c;
  const compliance_rate = total_count > 0 ? Math.round((compliant / total_count) * 100) : 0;
  res.json({ total, used, balance: total - used, usageRate: total > 0 ? Math.round((used / total) * 100) : 0, violations, partial, compliant, total_count, compliance_rate });
});

router.post('/:id/check', async (req, res) => {
  const record = db.prepare('SELECT * FROM fund_records WHERE id = ?').get(req.params.id) as FundRecord | undefined;
  if (!record) { res.status(404).json({ error: '记录不存在' }); return; }

  const ruleIssues = runRuleChecks(record);
  const { params } = req.body as { params: Record<string, unknown> };
  // 统一口径：本地端点无需 apiKey 即可参与语义审查
  const modelConfig: LLMConfig | null = buildLLMConfig(params || {}) as LLMConfig | null;

  // 无模型时只做规则初检：返回值显式标注「未经语义审查」，且状态一律保持 pending，
  // 不把初检结论写入 complianceStatus（避免把半成品当最终合规结论落库）
  if (!modelConfig) {
    const result = {
      complianceStatus: 'pending',
      issues: ruleIssues,
      suggestions: ['当前仅完成规则校验，请配置模型后再执行基于政策语义的深度审查'],
      summary: '规则引擎初检结果（未经 AI 语义审查，不作为最终合规结论）',
      checkMode: 'rule-only',
      semanticReviewed: false,
    };
    // 只记录规则检出的问题供留痕，不改最终合规状态
    db.prepare('UPDATE fund_records SET complianceIssues=? WHERE id=?')
      .run(JSON.stringify(ruleIssues), record.id);
    res.json({ success: true, result });
    return;
  }

  const knowledgeContext = buildKnowledgeContext(params);
  const prompt = `请对以下涉农资金使用记录进行合规性审查：

## 资金记录
- 年度：${record.year}年
- 资金来源：${record.source}
- 资金用途（预算）：${record.purpose}
- 预算金额：${record.budgetAmount}万元
- 拨付金额：${record.allocatedAmount}万元
- 使用金额：${record.usedAmount}万元
- 结余金额：${record.balanceAmount}万元
- 实际使用情况：${record.actualUsage || '未填写'}
- 政策依据：${record.policyBasis || '未填写'}

## 知识库政策上下文
${knowledgeContext || '（未引用知识库）'}

输出严格JSON格式：
{
  "complianceStatus": "compliant|partial|violation",
  "complianceRate": 0-100,
  "issues": [
    { "type": "用途偏差|比例超标|资金截留|程序违规|其他", "description": "问题描述", "severity": "critical|warning|info", "policyBasis": "依据" }
  ],
  "suggestions": ["建议1", "建议2"],
  "summary": "总体合规情况说明"
}`;

  try {
    const raw = await callLLM(
      modelConfig,
      [
        { role: 'system', content: '你是一个专业的涉农资金合规审计专家。请基于政策规定对资金使用情况进行合规性审查，输出严格JSON格式结果。' },
        { role: 'user', content: prompt },
      ],
      0.3,
      2000
    );

    let jsonStr = raw.trim();
    const match = jsonStr.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
    if (match) jsonStr = match[1];
    const aiResult = JSON.parse(jsonStr) as {
      complianceStatus: 'compliant' | 'partial' | 'violation';
      complianceRate: number;
      issues: RuleIssue[];
      suggestions: string[];
      summary: string;
    };

    const mergedIssues = [...ruleIssues, ...(Array.isArray(aiResult.issues) ? aiResult.issues : [])];
    const hasCritical = mergedIssues.some((i) => i.severity === 'critical');
    const hasWarning = mergedIssues.some((i) => i.severity === 'warning');
    const mergedStatus: 'compliant' | 'partial' | 'violation' = hasCritical ? 'violation' : hasWarning ? 'partial' : 'compliant';

    const result = {
      ...aiResult,
      complianceStatus: mergedStatus,
      issues: mergedIssues,
      checkMode: 'hybrid',
      summary: `${aiResult.summary}\n\n（已叠加规则引擎二次校验）`,
    };

    db.prepare('UPDATE fund_records SET complianceStatus=?, complianceIssues=? WHERE id=?')
      .run(result.complianceStatus, JSON.stringify(result.issues), record.id);

    res.json({ success: true, result });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    // 失败就是失败：只留规则问题痕迹，不回写合规结论，也不在错误响应里附带「兜底业务结果」
    db.prepare('UPDATE fund_records SET complianceIssues=? WHERE id=?')
      .run(JSON.stringify(ruleIssues), record.id);
    res.status(500).json({ error: `模型审查失败：${message}` });
  }
});

// ─────────────────────────────────────────────
// 从分析结果提取资金台账条目（B-5）
// ─────────────────────────────────────────────
router.post('/extract-from-task/:taskId', (req, res) => {
  const task = db.prepare('SELECT id, fileName, scene, result FROM tasks WHERE id = ?').get(req.params.taskId) as {
    id: string; fileName: string; scene: string; result: string | null;
  } | undefined;

  if (!task || !task.result) {
    res.status(404).json({ error: '任务不存在或无分析结果' });
    return;
  }

  let result: Record<string, unknown>;
  try { result = JSON.parse(task.result); } catch {
    res.status(400).json({ error: '结果格式错误' });
    return;
  }

  // 从分析结果中寻找资金相关字段
  const fundMentions: Array<{ source: string; description: string }> = [];
  const deviations = (result.deviations as Array<{ field: string; description: string; severity: string }>) || [];
  const suggestions = (result.suggestions as string[]) || [];

  for (const d of deviations) {
    const desc = `${d.field}: ${d.description}`;
    if (/资金|预算|拨付|专款|补贴|补助|经费|万元|亿元/.test(desc)) {
      fundMentions.push({ source: 'deviation', description: desc });
    }
  }
  for (const s of suggestions) {
    if (/资金|预算|拨付|专款|补贴|补助|经费|万元|亿元/.test(s)) {
      fundMentions.push({ source: 'suggestion', description: s });
    }
  }

  // 尝试从描述中提取金额（正则匹配常见格式）
  const extractedRecords: Array<{ source: string; purpose: string; amount: string }> = [];
  const amountRe = /(\d+(?:\.\d+)?)\s*(万元|亿元|千元|元)/g;
  for (const m of fundMentions) {
    const amounts: string[] = [];
    let match: RegExpExecArray | null;
    const re = new RegExp(amountRe.source, 'g');
    while ((match = re.exec(m.description)) !== null) {
      amounts.push(`${match[1]}${match[2]}`);
    }
    extractedRecords.push({
      source: m.source,
      purpose: m.description.slice(0, 100),
      amount: amounts.join(', ') || '待填写',
    });
  }

  res.json({
    taskId: task.id,
    fileName: task.fileName,
    extractedCount: extractedRecords.length,
    records: extractedRecords,
    hint: '以下为系统从分析结果中识别到的资金相关信息，请核实后手动添加到台账',
  });
});

export default router;
