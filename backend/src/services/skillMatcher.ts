/**
 * 技能匹配引擎
 *
 * 基于多维度评分的智能匹配算法：
 * - 关键词匹配（+10 per match）
 * - 触发条件匹配（keyword/fileType/taskType/regex，各有权重）
 * - 上下文匹配（+5 per context match）
 * - 优先级加权（skill.priority / 100 * 5 作为额外加分）
 *
 * 返回按评分降序排列的 MatchedSkill 列表
 */

// ── 类型定义 ──────────────────────────────────────────────────────

export interface SkillTrigger {
  type: 'keyword' | 'fileType' | 'taskType' | 'regex';
  pattern: string;
  weight?: number;
}

export interface SkillContext {
  page?: string;
  taskType?: 'policy' | 'material' | 'chain' | 'general';
  sceneId?: string;
  fileType?: string;
}

export interface MatchableSkill {
  id: string;
  name: string;
  description: string;
  active: boolean | number;
  triggers?: string | SkillTrigger[] | null;
  keywords?: string | string[] | null;
  contexts?: string | string[] | null;
  priority?: number | null;
  autoActivate?: boolean | number;
  category?: string;
  [key: string]: unknown;
}

export interface MatchedSkill {
  skill: MatchableSkill;
  score: number;
  matchedTriggers: Array<{ type: string; pattern: string; weight: number }>;
}

// ── 辅助函数 ──────────────────────────────────────────────────────

/** 安全解析 JSON 字段（数据库存储为 TEXT） */
function parseJsonField<T>(field: string | T[] | T | null | undefined): T[] {
  if (!field) return [];
  if (Array.isArray(field)) return field;
  if (typeof field === 'string') {
    try {
      const parsed = JSON.parse(field);
      return Array.isArray(parsed) ? parsed : [parsed];
    } catch {
      // 逗号分隔的关键词字符串
      return field.split(/[,，、\s]+/).filter(Boolean) as unknown as T[];
    }
  }
  return [field as T];
}

/** 判断 skill 是否激活 */
function isActive(skill: MatchableSkill): boolean {
  return skill.active === true || skill.active === 1;
}

// ── 核心匹配算法 ──────────────────────────────────────────────────

/**
 * 根据用户输入内容和上下文，对所有可用技能进行评分匹配
 *
 * @param content  用户输入文本（消息内容、文件内容摘要等）
 * @param context  当前上下文（页面、任务类型、场景ID、文件类型）
 * @param allSkills 全部技能列表（从数据库查询）
 * @returns 按评分降序排列的匹配结果
 */
export function matchSkills(
  content: string,
  context: SkillContext,
  allSkills: MatchableSkill[]
): MatchedSkill[] {
  const matches: MatchedSkill[] = [];
  const contentLower = content.toLowerCase();

  for (const skill of allSkills) {
    // 跳过未激活的技能
    if (!isActive(skill)) continue;

    let score = 0;
    const matchedTriggers: MatchedSkill['matchedTriggers'] = [];

    // 1. 关键词匹配（+10 per match）
    const keywords = parseJsonField<string>(skill.keywords);
    for (const keyword of keywords) {
      if (keyword && contentLower.includes(keyword.toLowerCase())) {
        score += 10;
        matchedTriggers.push({ type: 'keyword', pattern: keyword, weight: 10 });
      }
    }

    // 2. 触发条件匹配
    const triggers = parseJsonField<SkillTrigger>(skill.triggers);
    for (const trigger of triggers) {
      if (!trigger || !trigger.type || !trigger.pattern) continue;
      const weight = trigger.weight || getDefaultWeight(trigger.type);

      switch (trigger.type) {
        case 'keyword':
          if (contentLower.includes(trigger.pattern.toLowerCase())) {
            score += weight;
            matchedTriggers.push({ type: 'keyword', pattern: trigger.pattern, weight });
          }
          break;

        case 'taskType':
          if (context.taskType && context.taskType === trigger.pattern) {
            score += weight;
            matchedTriggers.push({ type: 'taskType', pattern: trigger.pattern, weight });
          }
          break;

        case 'fileType':
          if (context.fileType && context.fileType.toLowerCase() === trigger.pattern.toLowerCase()) {
            score += weight;
            matchedTriggers.push({ type: 'fileType', pattern: trigger.pattern, weight });
          }
          break;

        case 'regex':
          try {
            const regex = new RegExp(trigger.pattern, 'i');
            if (regex.test(content)) {
              score += weight;
              matchedTriggers.push({ type: 'regex', pattern: trigger.pattern, weight });
            }
          } catch {
            // 无效正则，跳过
          }
          break;
      }
    }

    // 3. 上下文匹配（+5 per match）
    const skillContexts = parseJsonField<string>(skill.contexts);
    if (skillContexts.length > 0) {
      // 页面匹配
      if (context.page && skillContexts.includes(context.page)) {
        score += 5;
        matchedTriggers.push({ type: 'context', pattern: `page:${context.page}`, weight: 5 });
      }
      // 场景ID匹配
      if (context.sceneId && skillContexts.includes(context.sceneId)) {
        score += 5;
        matchedTriggers.push({ type: 'context', pattern: `scene:${context.sceneId}`, weight: 5 });
      }
      // 任务类型匹配（在 contexts 中定义）
      if (context.taskType && skillContexts.includes(context.taskType)) {
        score += 5;
        matchedTriggers.push({ type: 'context', pattern: `taskType:${context.taskType}`, weight: 5 });
      }
    }

    // 4. 优先级加权（0-100 → 0-5 额外加分）
    const priority = skill.priority ?? 50;
    score += Math.round((priority / 100) * 5 * 10) / 10;

    if (score > 0) {
      matches.push({ skill, score, matchedTriggers });
    }
  }

  // 按分数降序排序
  return matches.sort((a, b) => b.score - a.score);
}

/** 获取触发类型的默认权重 */
function getDefaultWeight(type: SkillTrigger['type']): number {
  switch (type) {
    case 'keyword': return 10;
    case 'taskType': return 20;
    case 'fileType': return 15;
    case 'regex': return 15;
    default: return 10;
  }
}

/**
 * 快速判断某个技能是否应该自动激活（基于 autoActivate 标志 + 匹配分数）
 *
 * @param matched 匹配结果
 * @param threshold 自动激活的最低分数阈值（默认 20）
 * @returns 是否应该自动激活
 */
export function shouldAutoActivate(matched: MatchedSkill, threshold = 20): boolean {
  const autoFlag = matched.skill.autoActivate === true || matched.skill.autoActivate === 1;
  return autoFlag && matched.score >= threshold;
}

/**
 * 从匹配结果中选取最佳技能（考虑分数阈值和 autoActivate 标志）
 *
 * @param matches 匹配结果列表
 * @param minScore 最低分数阈值（默认 20）
 * @returns 最佳匹配的技能 ID，或 null
 */
export function pickBestMatch(matches: MatchedSkill[], minScore = 20): string | null {
  if (matches.length === 0) return null;
  const best = matches[0];
  if (best.score < minScore) return null;
  return best.skill.id;
}
