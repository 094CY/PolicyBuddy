import { Router } from 'express';
import db from '../db';
import { writeAudit, operatorFromReq } from '../utils/audit';
import fs from 'fs';
import path from 'path';
import { v4 as uuidv4 } from 'uuid';
import { callLLM, buildKnowledgeContext, buildLLMRequest, type LLMConfig } from '../utils/llm';
import { buildLLMConfig } from '../utils/modelConfig';
import * as skillService from '../services/skillService';

const router = Router();

// ─────────────────────────────────────────────
// 模板管理
// ─────────────────────────────────────────────
router.get('/templates', (_req, res) => {
  const rows = db.prepare('SELECT * FROM material_templates ORDER BY createdAt DESC').all();
  const templates = rows.map((r: any) => ({
    id: r.id,
    name: r.name,
    category: r.category,
    description: r.description,
    sections: JSON.parse(r.sections || '[]'),
  }));
  res.json(templates);
});

router.post('/templates', (req, res) => {
  const { name, category, description, sections } = req.body;
  const id = uuidv4();
  db.prepare('INSERT INTO material_templates (id, name, category, description, sections) VALUES (?, ?, ?, ?, ?)')
    .run(id, name, category || '', description || '', JSON.stringify(sections || []));
  res.json({ id });
});

router.delete('/templates/:id', (req, res) => {
  db.prepare('DELETE FROM material_templates WHERE id = ?').run(req.params.id);
  res.json({ success: true });
});

// ─────────────────────────────────────────────
// 材料生成（流式接口，SSE）
// ─────────────────────────────────────────────
router.post('/generate', async (req, res) => {
  const genOperator = operatorFromReq(req);
  writeAudit({ userId: genOperator?.userId, action: 'material_generate',
    detail: `发起材料生成：${String(req.body?.templateType || '材料')}`, paramsSnapshot: { model: req.body?.model } });
  const {
    templateId,
    inputs,
    prompt: userDirectPrompt,
    templateType,
    apiKey,
    apiEndpoint,
    model,
    knowledgeContext,
    referenceContent,
    referenceFileContent,
    conversationHistory,
    stream,
    auxSkillId,
    kbRefs,
    policyDocs: reqPolicyDocs,
    localKnowledges: reqLocalKnowledges,
    workDatas: reqWorkDatas,
  } = req.body;

  // 构建知识库规范上下文
  const deptTemplates = db.prepare('SELECT * FROM dept_templates ORDER BY updatedAt DESC').all() as any[];
  const industryStds = db.prepare('SELECT * FROM industry_standards ORDER BY updatedAt DESC').all() as any[];
  const docFormats = db.prepare('SELECT * FROM doc_formats ORDER BY updatedAt DESC').all() as any[];

  let knowledgeCtx = knowledgeContext || '';
  if (deptTemplates.length > 0) {
    knowledgeCtx += '\n【科室模板规范】\n' + deptTemplates.map((t: any) => `${t.dept} - ${t.docType}：\n${t.template}`).join('\n\n');
  }
  if (industryStds.length > 0) {
    knowledgeCtx += '\n【行业标准】\n' + industryStds.map((s: any) => `${s.industry}（${s.standard}）：${s.content}`).join('\n');
  }
  if (docFormats.length > 0) {
    knowledgeCtx += '\n【文件格式规范】\n' + docFormats.map((f: any) => `${f.docType}：${f.format}` + (f.example ? `\n示例：${f.example}` : '')).join('\n\n');
  }

  // 将前端传来的知识库引用（policy/local/workdata）注入 context
  if (reqPolicyDocs || reqLocalKnowledges || reqWorkDatas) {
    const kbCtx = buildKnowledgeContext({
      policyDocs: reqPolicyDocs || [],
      localKnowledges: reqLocalKnowledges || [],
      workDatas: reqWorkDatas || [],
      kbRefs: kbRefs || [],
      semanticQuery: typeof userDirectPrompt === 'string' ? userDirectPrompt.slice(0, 200) : '',
    });
    if (kbCtx) knowledgeCtx += '\n' + kbCtx;
  }

  // 辅助 Skill 追加（通过 SkillService 统一获取）
  let auxSkillExtra = '';
  if (auxSkillId) {
    const auxSkill = skillService.getSkillForChat(auxSkillId);
    const auxText = auxSkill?.systemPrompt || auxSkill?.mdContent || auxSkill?.description || '';
    if (auxText) auxSkillExtra = `\n\n【辅助技能指引】\n${auxText}`;
  }

  // 若无显式 auxSkillId 但有 templateType，自动从 skills_scenes 加载对应技能
  if (!auxSkillExtra && templateType) {
    const tplSkill = skillService.getSkillForMaterialTemplate(templateType);
    const tplText = tplSkill?.systemPrompt || tplSkill?.mdContent || tplSkill?.description || '';
    if (tplText) auxSkillExtra = `\n\n【材料技能指引】\n${tplText}`;
  }

  // 场景类型专属指令：M1–M7 每个场景都有真实不同的写作要求，
  // 不再让所有场景共用同一套通用指令（templateType 分支必须可达）。
  const sceneInstructionMap: Record<string, { name: string; instruction: string }> = {
    M1: { name: '工作总结', instruction: '按「基本情况—主要做法与成效—存在问题—下一步打算」结构撰写，成效要有可核对的量化表述，问题不回避。' },
    M2: { name: '项目申报书', instruction: '按「项目概况—政策依据—建设内容与规模—资金测算与来源—实施计划—预期效益—保障措施」结构撰写，资金测算须与输入金额一致，不得虚构数据。' },
    M3: { name: '调研报告', instruction: '按「调研背景与方式—现状与数据—主要问题及成因—对策建议」结构撰写，区分「已核实事实」与「建议判断」，不确定处明确标注。' },
    M4: { name: '整改方案', instruction: '按「问题清单—原因分析—整改目标—整改措施（逐条对应问题）—责任分工—完成时限—长效机制」结构撰写，每条措施必须对应一个具体问题，不得泛泛而谈。' },
    M5: { name: '请示报告', instruction: '严格按「请示缘由—请示事项—拟办意见—妥否请批示」结构，一文一事，结尾用规范请示语，不夹带报告内容。' },
    M6: { name: '政策宣传材料', instruction: '面向基层群众，语言通俗，按「政策是什么—谁能享受—怎么办—去哪办—常见误区」组织，政策条款必须准确，不使用夸张宣传语。' },
    M7: { name: '材料润色', instruction: '对原文做规范化润色，保留原有事实、数据与结构，不新增未经证实的政策依据；输出「润色后全文」与「逐条修改说明」两部分。' },
  };
  const sceneInfo = templateType ? sceneInstructionMap[templateType] : undefined;
  const sceneInstruction = sceneInfo
    ? `\n【本次材料类型：${sceneInfo.name}】\n${sceneInfo.instruction}`
    : '';
  // 「高级」字段（角色/地区/领域）真实进入指令，不再是死参数
  const roleInstruction = typeof (req.body as Record<string, unknown>).role === 'string' && (req.body as Record<string, unknown>).role
    ? `\n【输出视角】${(req.body as Record<string, unknown>).role}` : '';
  const regionInstruction = typeof (req.body as Record<string, unknown>).region === 'string' && (req.body as Record<string, unknown>).region
    ? `\n【适用地区】${(req.body as Record<string, unknown>).region}：引用该地区地方性规定，结合当地实际。` : '';
  const domainInstruction = typeof (req.body as Record<string, unknown>).domain === 'string' && (req.body as Record<string, unknown>).domain
    ? `\n【业务领域】${(req.body as Record<string, unknown>).domain}：优先引用该领域专项政策与技术标准。` : '';

  const systemPrompt = `你是一个专业的农业农村政策材料撰写助手，精通政府公文写作规范。

重要写作要求：
1. 语言风格符合政府公文规范：严谨、准确、简洁，用词规范
2. 结构完整，层次清晰，使用一、（一）、1. 等标准公文层级
3. 严格遵循下方格式规范（如有）
4. 输出完整 Markdown 格式，不添加解释性文字
5. 确保内容充实、逻辑严密，符合基层农业农村工作实际
6. 不虚构政策文号、金额、日期与事实；输入材料未提供的具体数据不要编造
${sceneInstruction}${roleInstruction}${regionInstruction}${domainInstruction}
${knowledgeCtx ? '\n' + knowledgeCtx : ''}${auxSkillExtra}`;

  // 构造用户 Prompt：templateType 优先决定结构，userDirectPrompt 作为本次具体要求。
  // 修复前 userDirectPrompt 恒非空导致 templateType 分支永不可达。
  let userPrompt = '';
  const refContent = referenceFileContent || referenceContent;
  const polishDims = ['行文规范', '逻辑深化'];

  if (templateType === 'M7') {
    // 材料润色：原文来自参考文件/需求描述，维度采用默认质量口径
    // 原文可来自上传附件、显式 referenceContent，或用户直接粘贴的需求描述
    const originalText = refContent || userDirectPrompt || '';
    if (!originalText.trim()) {
      res.status(400).json({ error: '材料润色：请粘贴/上传需要润色的原文，或在需求描述中给出原文' });
      return;
    }
    userPrompt = `请对以下政务材料进行专业润色优化，重点维度：${polishDims.join('、')}。

【润色要求】
1. 行文规范：用词符合政府公文标准，避免口语化、模糊性表达
2. 逻辑深化：加强段落层次感，论点论据更有力
3. 政策对齐：引用准确政策依据，确保与上级精神一致
4. 精简提炼：去除冗余表述，保持简洁有力

请输出：
一、润色后的完整全文（保留原有结构，用 Markdown 格式）
二、主要修改说明（逐点说明改动及原因，不超过10条）

【用户补充要求】
${userDirectPrompt || '（无）'}

【原始材料】
${originalText}`;
  } else if (templateType) {
    // M1–M6：类型化提示真实生效，用户输入作为具体要求
    const name = sceneInfo?.name || templateType;
    if (!userDirectPrompt?.trim() && !refContent?.trim()) {
      res.status(400).json({ error: '请填写材料要求或提供参考内容，系统不会凭空生成示例公文' });
      return;
    }
    userPrompt = `请生成一份完整的《${name}》。\n\n【本次具体要求】\n${userDirectPrompt || '（按该类材料标准结构撰写，未提供的具体数据不要编造）'}`;
    if (refContent) userPrompt += `\n\n【参考资料】\n${refContent}`;
  } else if (templateId) {
    // 模板式生成（保留既有能力）
    const templateRow = db.prepare('SELECT * FROM material_templates WHERE id = ?').get(templateId) as
      | { id: string; name: string; category: string; description: string; sections: string } | undefined;
    if (!templateRow) { res.status(404).json({ error: 'Template not found' }); return; }
    const sections = JSON.parse(templateRow.sections || '[]');
    userPrompt = `请生成《${templateRow.name}》，各章节要点如下：\n\n` +
      sections.map((s: any) => `## ${s.title}\n${(inputs as Record<string, string>)?.[s.title] || s.prompt || '（根据实际情况生成）'}\n`).join('\n');
    if (refContent) userPrompt += `\n\n【参考材料】\n${refContent}`;
  } else if (userDirectPrompt) {
    // 无场景类型的自由输入
    userPrompt = userDirectPrompt;
    if (refContent) userPrompt += `\n\n【参考资料】\n${refContent}`;
  } else {
    res.status(400).json({ error: '缺少必要参数' });
    return;
  }

  // 统一模型口径：本地端点（localhost/127.0.0.1）无需 apiKey 即可用；
  // 修复前硬编码要求 apiKey，导致 Ollama/oMLX 在材料模式必失败。
  const llmConfig: LLMConfig | null = buildLLMConfig({ apiKey, apiEndpoint, model }) as LLMConfig | null;

  // 流式响应（SSE）
  if (stream && llmConfig) {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');

    try {
      // 构建多轮对话历史：system + history + 本次 userPrompt
      const historyMsgs: Array<{ role: string; content: string }> = Array.isArray(conversationHistory) ? conversationHistory : [];
      const llmMessages = [
        { role: 'system', content: systemPrompt },
        ...historyMsgs,
        { role: 'user', content: userPrompt },
      ];

      // 统一请求描述：Ollama 走原生 /api/chat + think:false，避免推理型模型 content 为空
      const req = buildLLMRequest(llmConfig, llmMessages, { temperature: 0.5, maxTokens: 6000, stream: true });
      const llmRes = await fetch(req.url, {
        method: 'POST',
        headers: req.headers,
        body: JSON.stringify(req.body),
        signal: AbortSignal.timeout(180_000),
      });

      if (!llmRes.ok || !llmRes.body) {
        const errBody = await llmRes.text().catch(() => '');
        const reason = `模型服务返回 HTTP ${llmRes.status}${errBody ? `：${errBody.slice(0, 300)}` : ''}`;
        console.warn('[Materials] LLM 上游失败', reason);
        res.write(`data: ${JSON.stringify({ error: reason })}\n\n`);
        res.end();
        return;
      }

      const reader = llmRes.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          const trimmed = line.replace(/^data:\s*/, '').trim();
          if (!trimmed || trimmed === '[DONE]') continue;
          try {
            const json = JSON.parse(trimmed) as {
              choices?: Array<{ delta?: { content?: string } }>;
              message?: { content?: string };
              done?: boolean;
            };
            // OpenAI SSE 与 Ollama NDJSON 两种增量格式
            const delta = req.ollama
              ? (json.message?.content || '')
              : (json.choices?.[0]?.delta?.content || '');
            if (delta) res.write(`data: ${JSON.stringify({ content: delta })}\n\n`);
          } catch { /* skip malformed */ }
        }
      }
      res.write(`data: [DONE]\n\n`);
      res.end();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn('[Materials] SSE 生成失败', msg);
      res.write(`data: ${JSON.stringify({ error: msg })}\n\n`);
      res.end();
    }
    return;
  }

  // 非流式响应（普通 JSON）
  if (llmConfig) {
    try {
      const historyMsgs: Array<{ role: string; content: string }> = Array.isArray(conversationHistory) ? conversationHistory : [];
      const content = await callLLM(
        llmConfig,
        [
          { role: 'system', content: systemPrompt },
          ...historyMsgs,
          { role: 'user', content: userPrompt },
        ],
        0.5,
        // 非流式接口用于短请求与兼容调用；本地推理模型不设上限时会长时间不收尾，
        // 长文材料请走 stream=true 的流式接口，由调用方逐段接收。
        1200
      );
      res.json({ content, generatedBy: 'llm' });
      return;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      res.status(502).json({ error: '材料生成失败：' + message });
      return;
    }
  }

  res.status(400).json({
    error: '未配置可用模型，无法进行真实材料生成：请在「设置 → AI 模型」中配置并启用模型（本地 Ollama/oMLX 需先探测并填入真实模型 ID）',
    errorCode: 'MODEL_NOT_CONFIGURED',
  });
});

// ─────────────────────────────────────────────
// 导出 Word (.docx)
// ─────────────────────────────────────────────
router.post('/export-word', async (req, res) => {
  const { title, content, docType } = req.body as {
    title: string;
    content: string;   // Markdown 内容
    docType?: string;  // 文件类型标识（用于格式调整）
  };

  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { Document, Packer, Paragraph, TextRun, HeadingLevel, AlignmentType, BorderStyle } = require('docx');

    // 将 Markdown 转换为 docx 段落
    const lines = content.split('\n');
    const paragraphs: any[] = [];

    // 公文标题（红头文件样式）
    paragraphs.push(
      new Paragraph({
        text: title || '公文标题',
        heading: HeadingLevel.TITLE,
        alignment: AlignmentType.CENTER,
        spacing: { before: 400, after: 200 },
        run: {
          font: { name: '方正小标宋简体' },
          size: 44,  // 22pt
          color: 'CC0000',
          bold: true,
        },
      })
    );

    // 如果有文件类型，加上标识行
    if (docType) {
      paragraphs.push(
        new Paragraph({
          text: `文件类型：${docType}`,
          alignment: AlignmentType.CENTER,
          spacing: { after: 200 },
          run: { size: 24, color: '666666' },
        })
      );
    }

    // 解析 Markdown 行
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) {
        paragraphs.push(new Paragraph({ text: '' }));
        continue;
      }
      // H1
      if (trimmed.startsWith('# ')) {
        paragraphs.push(new Paragraph({
          text: trimmed.slice(2),
          heading: HeadingLevel.HEADING_1,
          spacing: { before: 300, after: 120 },
        }));
      }
      // H2
      else if (trimmed.startsWith('## ')) {
        paragraphs.push(new Paragraph({
          text: trimmed.slice(3),
          heading: HeadingLevel.HEADING_2,
          spacing: { before: 240, after: 80 },
        }));
      }
      // H3
      else if (trimmed.startsWith('### ')) {
        paragraphs.push(new Paragraph({
          text: trimmed.slice(4),
          heading: HeadingLevel.HEADING_3,
          spacing: { before: 160, after: 60 },
        }));
      }
      // 列表项
      else if (/^[-*]\s/.test(trimmed)) {
        paragraphs.push(new Paragraph({
          text: '• ' + trimmed.slice(2),
          indent: { left: 720 },
          spacing: { after: 40 },
        }));
      }
      // 有序列表
      else if (/^\d+\.\s/.test(trimmed)) {
        paragraphs.push(new Paragraph({
          text: trimmed,
          indent: { left: 720 },
          spacing: { after: 40 },
        }));
      }
      // 分割线
      else if (/^---+$/.test(trimmed)) {
        paragraphs.push(new Paragraph({
          border: { bottom: { color: 'AAAAAA', style: BorderStyle.SINGLE, size: 6 } },
          spacing: { before: 120, after: 120 },
        }));
      }
      // 普通段落（保留加粗处理）
      else {
        const runs: any[] = [];
        // 处理 **bold**
        const parts = trimmed.split(/(\*\*[^*]+\*\*)/g);
        for (const part of parts) {
          if (part.startsWith('**') && part.endsWith('**')) {
            runs.push(new TextRun({ text: part.slice(2, -2), bold: true, size: 24 }));
          } else if (part) {
            runs.push(new TextRun({ text: part, size: 24 }));
          }
        }
        paragraphs.push(new Paragraph({ children: runs, spacing: { after: 60 }, indent: { firstLine: 480 } }));
      }
    }

    const doc = new Document({
      sections: [{ properties: {}, children: paragraphs }],
      styles: {
        default: {
          document: {
            run: { font: { name: '仿宋_GB2312' }, size: 24 },  // 正文字体
          },
        },
      },
    });

    const buffer = await Packer.toBuffer(doc);
    const filename = encodeURIComponent(`${title || '公文'}_${new Date().toISOString().slice(0, 10)}.docx`);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${filename}`);
    res.send(buffer);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[Export Word]', err);
    res.status(500).json({ error: `Word导出失败：${msg}` });
  }
});

export default router;
