/**
 * SkillService - 统一的技能管理服务层
 *
 * 核心职责：
 * - 场景查询：根据场景类型获取关联技能列表
 * - 智能匹配：根据用户输入内容自动匹配最佳技能
 * - 批量操作：批量激活/禁用技能
 * - 导入导出：.skill.md 格式的完整导入导出（含 v3 字段）
 * - 详情查询：获取技能的完整配置信息
 */

import db from '../db';
import { randomUUID } from 'crypto';
import {
  matchSkills,
  pickBestMatch,
  shouldAutoActivate,
  type SkillContext,
  type MatchableSkill,
  type MatchedSkill,
} from './skillMatcher';

// ── 类型定义 ──────────────────────────────────────────────────────

export interface SkillRow {
  id: string;
  name: string;
  description: string;
  category: string;
  icon: string;
  active: number;
  source: string;
  systemPrompt?: string | null;
  promptPrefix?: string | null;
  mdContent?: string | null;
  version?: string;
  author?: string;
  sortOrder: number;
  createdAt: string;
  triggers?: string | null;
  priority?: number | null;
  contexts?: string | null;
  keywords?: string | null;
  autoActivate?: number | null;
}

export interface SkillDetail {
  id: string;
  name: string;
  description: string;
  category: string;
  icon: string;
  active: boolean;
  source: string;
  systemPrompt?: string | null;
  promptPrefix?: string | null;
  mdContent?: string | null;
  version?: string;
  author?: string;
  sortOrder: number;
  createdAt: string;
  triggers?: unknown[] | null;
  priority?: number | null;
  contexts?: string[] | null;
  keywords?: string[] | null;
  autoActivate?: boolean;
  scenes?: Array<{
    id: string;
    sceneType: string;
    isDefault: number;
    sortOrder: number;
  }>;
  triggersParsed?: unknown[];
  contextsParsed?: string[];
  keywordsParsed?: string[];
}

export interface SceneSkill {
  skill: SkillRow;
  sceneType: string;
  isDefault: number;
  sortOrder: number;
}

// ── 辅助函数 ──────────────────────────────────────────────────────

/** 将数据库行转换为前端友好格式（布尔值、JSON 解析） */
function formatSkillRow(row: SkillRow): Record<string, unknown> {
  return {
    ...row,
    active: Boolean(row.active),
    autoActivate: Boolean(row.autoActivate),
    triggers: safeJsonParse(row.triggers),
    contexts: safeJsonParse(row.contexts),
    keywords: safeJsonParse(row.keywords),
  };
}

function safeJsonParse<T>(val: string | T | null | undefined): T | null {
  if (val === null || val === undefined) return null;
  if (typeof val !== 'string') return val;
  try {
    const parsed = JSON.parse(val) as T;
    return Array.isArray(parsed) ? parsed : ([] as unknown as T);
  } catch {
    // 历史逗号分隔值统一拆成数组，绝不返回裸字符串
    return val.split(/[,，、;；\s]+/).filter(Boolean) as unknown as T;
  }
}

// ── 核心方法 ──────────────────────────────────────────────────────

/**
 * 获取某场景类型下的所有可用技能
 * 通过 skills_scenes 关联表查询
 */
export function getSkillsForScene(sceneType: string): SceneSkill[] {
  const rows = db.prepare(`
    SELECT s.*, ss.sceneType, ss.isDefault, ss.sortOrder as sceneSortOrder
    FROM skills s
    INNER JOIN skills_scenes ss ON s.id = ss.skillId
    WHERE ss.sceneType = ?
    ORDER BY ss.sortOrder, s.sortOrder
  `).all(sceneType) as Array<SkillRow & { sceneType: string; isDefault: number; sceneSortOrder: number }>;

  return rows.map((r) => ({
    skill: {
      id: r.id,
      name: r.name,
      description: r.description,
      category: r.category,
      icon: r.icon,
      active: r.active,
      source: r.source,
      systemPrompt: r.systemPrompt,
      promptPrefix: r.promptPrefix,
      mdContent: r.mdContent,
      version: r.version,
      author: r.author,
      sortOrder: r.sortOrder,
      createdAt: r.createdAt,
      triggers: r.triggers,
      priority: r.priority,
      contexts: r.contexts,
      keywords: r.keywords,
      autoActivate: r.autoActivate,
    },
    sceneType: r.sceneType,
    isDefault: r.isDefault,
    sortOrder: r.sceneSortOrder,
  }));
}

/**
 * 获取所有场景与技能的关联关系（用于前端动态渲染）
 * 返回按场景类型分组的技能列表
 */
export function getAllSceneSkills(): Record<string, SceneSkill[]> {
  const rows = db.prepare(`
    SELECT s.*, ss.sceneType, ss.isDefault, ss.sortOrder as sceneSortOrder
    FROM skills s
    INNER JOIN skills_scenes ss ON s.id = ss.skillId
    ORDER BY ss.sceneType, ss.sortOrder, s.sortOrder
  `).all() as Array<SkillRow & { sceneType: string; isDefault: number; sceneSortOrder: number }>;

  const grouped: Record<string, SceneSkill[]> = {};
  for (const r of rows) {
    if (!grouped[r.sceneType]) grouped[r.sceneType] = [];
    grouped[r.sceneType].push({
      skill: {
        id: r.id,
        name: r.name,
        description: r.description,
        category: r.category,
        icon: r.icon,
        active: r.active,
        source: r.source,
        systemPrompt: r.systemPrompt,
        promptPrefix: r.promptPrefix,
        mdContent: r.mdContent,
        version: r.version,
        author: r.author,
        sortOrder: r.sortOrder,
        createdAt: r.createdAt,
        triggers: r.triggers,
        priority: r.priority,
        contexts: r.contexts,
        keywords: r.keywords,
        autoActivate: r.autoActivate,
      },
      sceneType: r.sceneType,
      isDefault: r.isDefault,
      sortOrder: r.sceneSortOrder,
    });
  }
  return grouped;
}

/**
 * 根据内容自动匹配技能
 */
export function matchSkillsByContent(
  content: string,
  context: SkillContext
): MatchedSkill[] {
  const allSkills = db.prepare(
    'SELECT * FROM skills WHERE active = 1 AND autoActivate = 1 ORDER BY priority DESC'
  ).all() as MatchableSkill[];

  return matchSkills(content, context, allSkills);
}

/**
 * 根据内容自动匹配最佳技能（便捷方法）
 */
export function matchBestSkill(
  content: string,
  context: SkillContext,
  minScore = 20
): MatchedSkill | null {
  const matches = matchSkillsByContent(content, context);
  if (matches.length === 0) return null;
  const best = matches[0];
  if (best.score < minScore) return null;
  return best;
}

/**
 * 获取技能详细信息（含场景关联）
 */
export function getSkillDetail(skillId: string): SkillDetail | null {
  const row = db.prepare('SELECT * FROM skills WHERE id = ?').get(skillId) as SkillRow | undefined;
  if (!row) return null;

  const scenes = db.prepare(
    'SELECT * FROM skills_scenes WHERE skillId = ? ORDER BY sortOrder'
  ).all(skillId) as Array<{ id: string; sceneType: string; isDefault: number; sortOrder: number }>;

  return {
    ...formatSkillRow(row),
    scenes,
    triggersParsed: safeJsonParse<unknown[]>(row.triggers) || undefined,
    contextsParsed: safeJsonParse<string[]>(row.contexts) || undefined,
    keywordsParsed: safeJsonParse<string[]>(row.keywords) || undefined,
  } as SkillDetail;
}

/**
 * 批量激活/禁用技能
 */
export function batchToggleSkills(ids: string[], active: boolean): { updated: number } {
  const stmt = db.prepare('UPDATE skills SET active = ? WHERE id = ?');
  let updated = 0;
  for (const id of ids) {
    const result = stmt.run(active ? 1 : 0, id);
    updated += result.changes;
  }
  return { updated };
}

/**
 * 导出技能为完整的 .skill.md 格式（含 v3 字段）
 */
export function exportSkillAsMarkdown(skillId: string): string | null {
  const row = db.prepare('SELECT * FROM skills WHERE id = ?').get(skillId) as SkillRow | undefined;
  if (!row) return null;

  const keywords = safeJsonParse<string[]>(row.keywords);
  const contexts = safeJsonParse<string[]>(row.contexts);
  const triggers = safeJsonParse(row.triggers);
  const scenes = db.prepare('SELECT sceneType FROM skills_scenes WHERE skillId = ? ORDER BY sceneType')
    .all(skillId) as Array<{ sceneType: string }>;

  /** 通用 Agent Skills 使用 YAML 双引号标量，特殊字符不会破坏 frontmatter */
  const y = (v: unknown) => JSON.stringify(String(v ?? ''));
  const fmLines: string[] = [
    '---',
    `name: ${y(row.name)}`,
    `description: ${y(row.description || '')}`,
    `version: ${y(row.version || '1.0.0')}`,
    `category: ${y(row.category)}`,
  ];
  if (row.autoActivate) fmLines.push('autoActivate: true');
  if (Array.isArray(keywords) && keywords.length) fmLines.push(`keywords: ${JSON.stringify(keywords)}`);
  if (Array.isArray(contexts) && contexts.length) fmLines.push(`contexts: ${JSON.stringify(contexts)}`);
  if (Array.isArray(triggers) && triggers.length) fmLines.push(`triggers: ${JSON.stringify(triggers)}`);
  if (scenes.length) fmLines.push(`scenes: ${JSON.stringify(scenes.map((x) => x.sceneType))}`);
  fmLines.push('---', '');

  // 标准格式：Markdown 正文就是指令。仅当存在与正文不同的私有系统提示词时，
  // 才追加 ```system-prompt 代码块，保证导出-导入往返不丢指令。
  const body = (row.mdContent || row.systemPrompt || `## ${row.name}\n\n${row.description || ''}`).trim();
  const sections = [fmLines.join('\n'), body];
  if (row.systemPrompt && row.mdContent && row.systemPrompt.trim() !== row.mdContent.trim()) {
    sections.push(`\n\`\`\`system-prompt\n${row.systemPrompt}\n\`\`\``);
  }
  if (row.promptPrefix) sections.push(`\n\`\`\`prompt-prefix\n${row.promptPrefix}\n\`\`\``);
  return sections.join('\n').trim();
}

/**
 * 绑定技能到场景
 */
export function bindSkillToScene(skillId: string, sceneType: string, isDefault = 0, sortOrder = 0): string {
  const id = randomUUID();
  db.prepare(
    'INSERT OR REPLACE INTO skills_scenes (id, skillId, sceneType, isDefault, sortOrder) VALUES (?, ?, ?, ?, ?)'
  ).run(id, skillId, sceneType, isDefault, sortOrder);
  return id;
}

/**
 * 解除技能与场景的绑定
 */
export function unbindSkillFromScene(skillId: string, sceneType: string): { deleted: number } {
  const result = db.prepare(
    'DELETE FROM skills_scenes WHERE skillId = ? AND sceneType = ?'
  ).run(skillId, sceneType);
  return { deleted: result.changes };
}

/**
 * 获取技能在聊天中使用的完整信息（name, description, systemPrompt, promptPrefix）
 */
export function getSkillForChat(skillId: string) {
  return db.prepare(
    'SELECT name, description, systemPrompt, promptPrefix, mdContent FROM skills WHERE id = ? AND active = 1'
  ).get(skillId) as { name: string; description: string; systemPrompt?: string; promptPrefix?: string; mdContent?: string } | undefined;
}

/**
 * 根据 templateType 获取对应的材料技能
 * 从 skills_scenes 查询 material_M* 类型的关联
 */
export function getSkillForMaterialTemplate(templateType: string) {
  const sceneType = `material_${templateType}`;
  const row = db.prepare(`
    SELECT s.name, s.description, s.systemPrompt, s.promptPrefix, s.mdContent, s.id
    FROM skills s
    INNER JOIN skills_scenes ss ON s.id = ss.skillId
    WHERE ss.sceneType = ? AND s.active = 1
    ORDER BY ss.isDefault DESC
    LIMIT 1
  `).get(sceneType) as { name: string; description: string; systemPrompt?: string; promptPrefix?: string; mdContent?: string; id: string } | undefined;
  return row;
}
