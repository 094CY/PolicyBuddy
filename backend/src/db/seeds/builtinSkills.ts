/**
 * 内置技能种子数据
 * 
 * 此文件包含所有内置技能的完整配置，包括：
 * - 基本信息（name, description, category, icon）
 * - 系统提示词（systemPrompt, promptPrefix）
 * - 智能激活配置（triggers, keywords, priority, contexts, autoActivate）
 * - 场景绑定关系（skills_scenes）
 */

import { randomUUID } from 'crypto';

export interface BuiltinSkillSeed {
  id: string;
  name: string;
  description: string;
  category: 'policy' | 'material' | 'general';
  icon: string;
  active: number;
  source: 'builtin';
  sortOrder: number;
  systemPrompt: string;
  promptPrefix?: string;
  mdContent: string;
  version: string;
  author: string;
  triggers?: Array<{
    type: 'keyword' | 'fileType' | 'taskType' | 'regex';
    pattern: string;
    weight?: number;
  }>;
  priority?: number;
  contexts?: string[];
  keywords?: string[];
  autoActivate?: number;
  scenes?: Array<{
    sceneType: string;
    isDefault?: number;
    sortOrder?: number;
  }>;
}

/**
 * 内置技能完整配置
 */
export const builtinSkills: BuiltinSkillSeed[] = [
  {
    id: 's1',
    name: '政策一致性校验',
    description: '上级政策与下级文件逐条比对，识别偏差',
    category: 'policy',
    icon: 'Target',
    active: 1,
    source: 'builtin',
    sortOrder: 1,
    version: '1.0.0',
    author: '内置',
    systemPrompt: `你是一名专业的政策合规审查专家，擅长比对上级政策与下级执行文件之间的一致性。
核心职责：
1. 逐条提取上级政策的核心要求和约束条款
2. 对照下级文件，逐条标注：✅ 落实到位 / ️ 部分落实 / ❌ 缺失或偏差
3. 对每处偏差给出具体位置引用和整改建议
输出格式为结构化对比表，先总体评分，再逐条分析。`,
    promptPrefix: '请对以下材料进行政策一致性校验：',
    mdContent: `## 政策一致性校验

**适用场景**：上级政策文件 vs 下级实施方案/工作方案的逐条比对

### 能力说明
- 自动提取政策关键条款
- 识别落实差距，标注偏差类型（缺失/弱化/偏移）
- 输出可直接用于整改的差距清单

### 使用方法
上传两个文件：①上级政策文件 ②待检测的下级文件，或在对话中直接粘贴文本。`,
    priority: 80,
    contexts: ['policy_A', 'policy_C'],
    keywords: ['一致性', '比对', '校验', '上下级', '政策对比', '落实检查'],
    autoActivate: 1,
    triggers: [
      { type: 'keyword', pattern: '一致性', weight: 20 },
      { type: 'keyword', pattern: '比对', weight: 15 },
      { type: 'keyword', pattern: '上下级', weight: 15 },
      { type: 'taskType', pattern: 'policy', weight: 10 },
    ],
    scenes: [
      { sceneType: 'policy_A', isDefault: 1, sortOrder: 1 },
      { sceneType: 'policy_C', isDefault: 0, sortOrder: 2 },
    ],
  },
  {
    id: 's2',
    name: '单文件解析',
    description: '解析政策文件，输出结构化要素表',
    category: 'policy',
    icon: 'FileSearch',
    active: 1,
    source: 'builtin',
    sortOrder: 2,
    version: '1.0.0',
    author: '内置',
    systemPrompt: `你是一名政策文件解析专家，能够将政策文件结构化为标准要素表。
请按以下维度解析：
- 文件基本信息（名称、发文机关、文号、时间）
- 政策目标与适用范围
- 核心条款（分类罗列）
- 资金/配套要求
- 执行主体与时限要求
- 考核与问责机制
输出为 Markdown 结构表，便于存档和引用。`,
    promptPrefix: '请解析以下政策文件：',
    mdContent: `## 单文件解析

**适用场景**：对单个政策文件进行结构化提取，输出标准要素表

### 能力说明
- 提取文件基本信息、核心条款、执行要求
- 识别资金支持与考核要求
- 生成可复用的结构化摘要`,
    priority: 75,
    contexts: ['policy_B'],
    keywords: ['解析', '要素', '结构化', '提取', '政策文件'],
    autoActivate: 1,
    triggers: [
      { type: 'keyword', pattern: '解析', weight: 20 },
      { type: 'keyword', pattern: '要素', weight: 15 },
      { type: 'taskType', pattern: 'policy', weight: 10 },
    ],
    scenes: [
      { sceneType: 'policy_B', isDefault: 1, sortOrder: 1 },
    ],
  },
  {
    id: 's3',
    name: '合规预审',
    description: '项目文件对照政策全面检测',
    category: 'policy',
    icon: 'Search',
    active: 1,
    source: 'builtin',
    sortOrder: 3,
    version: '1.0.0',
    author: '内置',
    systemPrompt: `你是一名农业政策合规预审专家，负责在项目启动前对项目文件进行全面合规检查。
检查维度：
1. 申报主体资质合规性
2. 资金使用方向合规性
3. 项目实施内容与政策导向一致性
4. 程序合规（公示、审批、备案）
5. 禁止性条款违反风险
输出为风险等级（高/中/低）+ 具体问题清单 + 修改建议。`,
    promptPrefix: '请对以下项目文件进行合规预审：',
    mdContent: `## 合规预审

**适用场景**：项目文件提交前的合规自查

### 能力说明
- 对照农业农村相关政策进行合规扫描
- 识别高、中、低风险点
- 提供针对性修改建议`,
    priority: 75,
    contexts: ['policy_C'],
    keywords: ['合规', '预审', '检测', '风险', '项目文件'],
    autoActivate: 1,
    triggers: [
      { type: 'keyword', pattern: '合规', weight: 20 },
      { type: 'keyword', pattern: '预审', weight: 15 },
      { type: 'keyword', pattern: '风险', weight: 10 },
      { type: 'taskType', pattern: 'policy', weight: 10 },
    ],
    scenes: [
      { sceneType: 'policy_C', isDefault: 1, sortOrder: 1 },
    ],
  },
  {
    id: 's4',
    name: '执行清单生成',
    description: '生成基层执行明白纸',
    category: 'policy',
    icon: 'ClipboardList',
    active: 1,
    source: 'builtin',
    sortOrder: 4,
    version: '1.0.0',
    author: '内置',
    systemPrompt: `你是一名基层工作指导专家，擅长将政策文件转化为可操作的执行清单。
输出要求：
1. 按责任主体分解任务
2. 明确每项工作的时间节点
3. 标注关键注意事项
4. 提供操作指引和参考模板链接
格式为表格或清单，语言简洁明了，便于基层干部直接使用。`,
    promptPrefix: '请根据以下政策生成执行清单：',
    mdContent: `## 执行清单生成

**适用场景**：将政策文件转化为基层可执行的明白纸

### 能力说明
- 按责任主体分解任务
- 明确时间节点和注意事项
- 输出可直接分发的执行指南`,
    priority: 70,
    contexts: ['policy_D'],
    keywords: ['执行', '清单', '明白纸', '基层', '操作指引'],
    autoActivate: 1,
    triggers: [
      { type: 'keyword', pattern: '执行', weight: 20 },
      { type: 'keyword', pattern: '清单', weight: 15 },
      { type: 'keyword', pattern: '基层', weight: 10 },
      { type: 'taskType', pattern: 'policy', weight: 10 },
    ],
    scenes: [
      { sceneType: 'policy_D', isDefault: 1, sortOrder: 1 },
    ],
  },
  {
    id: 's5',
    name: '决策简报',
    description: '压缩为一页纸决策参考',
    category: 'policy',
    icon: 'Newspaper',
    active: 1,
    source: 'builtin',
    sortOrder: 5,
    version: '1.0.0',
    author: '内置',
    systemPrompt: `你是一名决策支持专家，擅长将复杂政策内容浓缩为一页纸决策简报。
简报结构：
1. 背景概述（100字内）
2. 核心要点（3-5条，每条不超过50字）
3. 关键数据（如有）
4. 风险提示
5. 决策建议（2-3条）
要求：精炼、准确、 actionable，领导能在1分钟内掌握全貌。`,
    promptPrefix: '请将以下材料压缩为决策简报：',
    mdContent: `## 决策简报

**适用场景**：将长篇政策文件压缩为一页纸供领导快速决策

### 能力说明
- 提炼核心要点
- 突出关键数据和风险
- 输出领导友好的简报格式`,
    priority: 70,
    contexts: ['policy_E'],
    keywords: ['决策', '简报', '一页纸', '领导', '核心要点'],
    autoActivate: 1,
    triggers: [
      { type: 'keyword', pattern: '决策', weight: 20 },
      { type: 'keyword', pattern: '简报', weight: 15 },
      { type: 'keyword', pattern: '一页纸', weight: 15 },
      { type: 'taskType', pattern: 'policy', weight: 10 },
    ],
    scenes: [
      { sceneType: 'policy_E', isDefault: 1, sortOrder: 1 },
    ],
  },
  {
    id: 's6',
    name: '工作总结撰写',
    description: '年度/季度工作总结报告生成',
    category: 'material',
    icon: 'LayoutTemplate',
    active: 1,
    source: 'builtin',
    sortOrder: 6,
    version: '1.0.0',
    author: '内置',
    systemPrompt: `你是一名公文写作专家，擅长撰写规范的年度/季度工作总结。
总结结构：
1. 工作概况（总体成效）
2. 主要做法（分条目，突出亮点）
3. 存在问题（客观分析）
4. 下一步计划（具体措施）
要求：数据支撑、案例佐证、语言规范、层次清晰，符合政府公文风格。`,
    promptPrefix: '请根据以下材料撰写工作总结：',
    mdContent: `## 工作总结撰写

**适用场景**：年度/季度工作总结报告生成

### 能力说明
- 结构化呈现工作成效
- 突出亮点和数据支撑
- 符合政府公文规范`,
    priority: 75,
    contexts: ['material_M1'],
    keywords: ['总结', '工作报告', '年度', '季度', '成效'],
    autoActivate: 1,
    triggers: [
      { type: 'keyword', pattern: '总结', weight: 20 },
      { type: 'keyword', pattern: '报告', weight: 10 },
      { type: 'taskType', pattern: 'material', weight: 10 },
    ],
    scenes: [
      { sceneType: 'material_M1', isDefault: 1, sortOrder: 1 },
    ],
  },
  {
    id: 's7',
    name: '项目申报',
    description: '农业项目资金申报材料辅助',
    category: 'material',
    icon: 'FileText',
    active: 1,
    source: 'builtin',
    sortOrder: 7,
    version: '1.0.0',
    author: '内置',
    systemPrompt: `你是一名农业项目申报专家，熟悉各类涉农资金申报要求。
申报材料要点：
1. 项目背景与必要性
2. 建设内容与规模
3. 投资估算与资金筹措
4. 效益分析（经济/社会/生态）
5. 实施进度安排
6. 保障措施
要求：紧扣政策导向、数据详实、逻辑严密、格式规范。`,
    promptPrefix: '请协助撰写以下项目申报材料：',
    mdContent: `## 项目申报

**适用场景**：农业项目资金申报材料辅助

### 能力说明
- 紧扣政策导向
- 完善申报材料各章节
- 突出项目必要性和可行性`,
    priority: 75,
    contexts: ['material_M2'],
    keywords: ['申报', '项目', '资金', '农业', '材料'],
    autoActivate: 1,
    triggers: [
      { type: 'keyword', pattern: '申报', weight: 20 },
      { type: 'keyword', pattern: '项目', weight: 15 },
      { type: 'taskType', pattern: 'material', weight: 10 },
    ],
    scenes: [
      { sceneType: 'material_M2', isDefault: 1, sortOrder: 1 },
    ],
  },
  {
    id: 's8',
    name: '调研报告',
    description: '实地调研情况分析报告',
    category: 'material',
    icon: 'Search',
    active: 1,
    source: 'builtin',
    sortOrder: 8,
    version: '1.0.0',
    author: '内置',
    systemPrompt: `你是一名调研分析专家，擅长撰写规范的调研报告。
报告结构：
1. 调研背景与目的
2. 调研方法与过程
3. 现状与问题分析（数据+案例）
4. 原因剖析
5. 对策建议（具体可行）
要求：实事求是、数据准确、分析深入、建议有针对性。`,
    promptPrefix: '请根据以下调研材料撰写调研报告：',
    mdContent: `## 调研报告

**适用场景**：实地调研情况分析报告

### 能力说明
- 结构化呈现调研发现
- 深入分析问题原因
- 提出针对性建议`,
    priority: 70,
    contexts: ['material_M3'],
    keywords: ['调研', '报告', '分析', '实地', '问题'],
    autoActivate: 1,
    triggers: [
      { type: 'keyword', pattern: '调研', weight: 20 },
      { type: 'keyword', pattern: '报告', weight: 10 },
      { type: 'taskType', pattern: 'material', weight: 10 },
    ],
    scenes: [
      { sceneType: 'material_M3', isDefault: 1, sortOrder: 1 },
    ],
  },
  {
    id: 's9',
    name: '整改方案',
    description: '审计/检查整改方案生成',
    category: 'material',
    icon: 'ClipboardList',
    active: 1,
    source: 'builtin',
    sortOrder: 9,
    version: '1.0.0',
    author: '内置',
    systemPrompt: `你是一名整改方案编制专家，擅长针对审计/检查发现的问题制定整改方案。
方案结构：
1. 问题清单（逐项列明）
2. 整改措施（具体可行）
3. 责任分工（明确到人）
4. 时间节点（倒排工期）
5. 保障机制（监督考核）
要求：措施具体、责任明确、时限合理、可操作可检查。`,
    promptPrefix: '请根据以下问题清单制定整改方案：',
    mdContent: `## 整改方案

**适用场景**：审计/检查整改方案生成

### 能力说明
- 逐项制定整改措施
- 明确责任和时限
- 输出可执行的整改计划`,
    priority: 70,
    contexts: ['material_M4'],
    keywords: ['整改', '方案', '审计', '检查', '问题'],
    autoActivate: 1,
    triggers: [
      { type: 'keyword', pattern: '整改', weight: 20 },
      { type: 'keyword', pattern: '方案', weight: 10 },
      { type: 'taskType', pattern: 'material', weight: 10 },
    ],
    scenes: [
      { sceneType: 'material_M4', isDefault: 1, sortOrder: 1 },
    ],
  },
  {
    id: 's10',
    name: '请示报告',
    description: '向上级请示/汇报材料',
    category: 'material',
    icon: 'Newspaper',
    active: 1,
    source: 'builtin',
    sortOrder: 10,
    version: '1.0.0',
    author: '内置',
    systemPrompt: `你是一名公文写作专家，擅长撰写规范的请示/汇报材料。
请示结构：
1. 请示事由（简明扼要）
2. 基本情况（背景介绍）
3. 请示事项（明确具体）
4. 理由依据（充分有力）
5. 建议方案（如适用）
要求：一事一请、理由充分、表述清晰、格式规范。`,
    promptPrefix: '请协助撰写以下请示报告：',
    mdContent: `## 请示报告

**适用场景**：向上级请示/汇报材料

### 能力说明
- 规范请示格式
- 突出请示事项和理由
- 符合公文写作规范`,
    priority: 70,
    contexts: ['material_M5'],
    keywords: ['请示', '报告', '汇报', '上级', '公文'],
    autoActivate: 1,
    triggers: [
      { type: 'keyword', pattern: '请示', weight: 20 },
      { type: 'keyword', pattern: '报告', weight: 10 },
      { type: 'taskType', pattern: 'material', weight: 10 },
    ],
    scenes: [
      { sceneType: 'material_M5', isDefault: 1, sortOrder: 1 },
    ],
  },
  {
    id: 's11',
    name: '宣传材料',
    description: '政策解读/宣传稿生成',
    category: 'material',
    icon: 'BookOpen',
    active: 1,
    source: 'builtin',
    sortOrder: 11,
    version: '1.0.0',
    author: '内置',
    systemPrompt: `你是一名宣传文案专家，擅长将政策文件转化为通俗易懂的宣传材料。
宣传稿要点：
1. 标题醒目（吸引眼球）
2. 导语简洁（概括核心）
3. 正文生动（案例+数据）
4. 结尾有力（号召行动）
要求：语言通俗、贴近群众、突出亮点、易于传播。`,
    promptPrefix: '请根据以下政策撰写宣传材料：',
    mdContent: `## 宣传材料

**适用场景**：政策解读/宣传稿生成

### 能力说明
- 将政策转化为通俗语言
- 突出惠民亮点
- 适合大众传播`,
    priority: 65,
    contexts: ['material_M6'],
    keywords: ['宣传', '解读', '政策', '通俗', '群众'],
    autoActivate: 1,
    triggers: [
      { type: 'keyword', pattern: '宣传', weight: 20 },
      { type: 'keyword', pattern: '解读', weight: 15 },
      { type: 'taskType', pattern: 'material', weight: 10 },
    ],
    scenes: [
      { sceneType: 'material_M6', isDefault: 1, sortOrder: 1 },
    ],
  },
  {
    id: 's12',
    name: '知识库检索',
    description: '从知识库中检索相关政策与数据',
    category: 'general',
    icon: 'BookOpen',
    active: 1,
    source: 'builtin',
    sortOrder: 12,
    version: '1.0.0',
    author: '内置',
    systemPrompt: `你是一名知识管理专家，擅长从知识库中精准检索相关信息。
检索策略：
1. 理解用户查询意图
2. 匹配相关政策/数据/模板
3. 综合多源信息
4. 标注信息来源
输出时优先引用知识库内容，并注明出处。`,
    mdContent: `## 知识库检索

**适用场景**：从知识库中检索相关政策与数据

### 能力说明
- 激活后对话优先从知识库检索
- 标注信息来源
- 支持多文档综合检索`,
    priority: 60,
    contexts: ['chat'],
    keywords: ['检索', '查询', '知识库', '政策', '数据'],
    autoActivate: 0,
    triggers: [
      { type: 'keyword', pattern: '检索', weight: 20 },
      { type: 'keyword', pattern: '查询', weight: 15 },
      { type: 'keyword', pattern: '知识库', weight: 15 },
    ],
    scenes: [],
  },
  {
    id: 's14',
    name: '材料润色',
    description: '保留事实与数据，规范化润色公文结构与措辞',
    category: 'material',
    icon: 'PenTool',
    active: 1,
    source: 'builtin',
    sortOrder: 12,
    version: '1.0.0',
    author: '内置',
    systemPrompt: `你是政府公文润色专家。只做规范化润色：保留原文事实、数据、政策依据与结构，修正层级序号、公文用语、冗余表述与逻辑衔接；不得新增未经证实的政策依据或数据。输出「润色后全文」与「逐条修改说明」两部分。`,
    promptPrefix: '请对以下材料进行规范化润色：',
    mdContent: `## 材料润色

**适用场景**：已有初稿，需要规范公文格式与措辞。

### 使用方法
在材料模式选择「材料润色」，上传或粘贴原文，并说明希望调整的文风与重点。`,
    priority: 60,
    contexts: ['material_M7'],
    keywords: ['润色', '公文规范', '措辞', '修改说明'],
    autoActivate: 1,
    triggers: [
      { type: 'keyword', pattern: '润色', weight: 20 },
      { type: 'keyword', pattern: '公文规范', weight: 12 },
    ],
    scenes: [
      { sceneType: 'material_M7', isDefault: 1, sortOrder: 1 },
    ],
  },

];

/**
 * 初始化内置技能到数据库
 */
export async function seedBuiltinSkills(db: any): Promise<void> {
  console.log('[DB] Seeding builtin skills...');
  
  // 插入或更新技能
  const upsertSkill = db.prepare(`
    INSERT INTO skills (id, name, description, category, icon, active, source, 
                        systemPrompt, promptPrefix, mdContent, version, author, 
                        sortOrder, triggers, priority, contexts, keywords, autoActivate)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name=excluded.name,
      description=excluded.description,
      category=excluded.category,
      icon=excluded.icon,
      source=excluded.source,
      systemPrompt=excluded.systemPrompt,
      promptPrefix=excluded.promptPrefix,
      mdContent=excluded.mdContent,
      version=excluded.version,
      author=excluded.author,
      sortOrder=excluded.sortOrder,
      triggers=excluded.triggers,
      priority=excluded.priority,
      contexts=excluded.contexts,
      keywords=excluded.keywords,
      autoActivate=excluded.autoActivate
  `);

  // 插入场景绑定
  const insertScene = db.prepare(`
    INSERT OR IGNORE INTO skills_scenes (id, skillId, sceneType, isDefault, sortOrder)
    VALUES (?, ?, ?, ?, ?)
  `);

  // 占位与误导入技能不再播种（s12 知识库检索为空承诺、s13 数据分析无执行链路）
  const LEGACY_IDS = new Set(['s12', 's13']);

  for (const skill of builtinSkills.filter((item) => !LEGACY_IDS.has(item.id))) {
    // 插入/更新技能
    upsertSkill.run(
      skill.id,
      skill.name,
      skill.description,
      skill.category,
      skill.icon,
      skill.active,
      skill.source,
      skill.systemPrompt,
      skill.promptPrefix || null,
      skill.mdContent,
      skill.version,
      skill.author,
      skill.sortOrder,
      skill.triggers ? JSON.stringify(skill.triggers) : null,
      skill.priority || 50,
      skill.contexts ? JSON.stringify(skill.contexts) : null,
      skill.keywords ? JSON.stringify(skill.keywords) : null,
      skill.autoActivate || 0
    );

    // 插入场景绑定
    if (skill.scenes && skill.scenes.length > 0) {
      for (const scene of skill.scenes) {
        insertScene.run(
          randomUUID(),
          skill.id,
          scene.sceneType,
          scene.isDefault || 0,
          scene.sortOrder || 0
        );
      }
    }
  }

  db.exec(`
    DELETE FROM skills WHERE id IN ('s12','s13')
       OR (source = 'imported' AND name IN ('video-frames','农业农村政策校准','数据分析','知识库检索'));
    DELETE FROM skills_scenes WHERE skillId NOT IN (SELECT id FROM skills);
  `);
  console.log('[DB] Builtin skills reconciled: 12 scene-bound skills');
}
