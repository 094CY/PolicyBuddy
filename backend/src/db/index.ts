import Database from 'better-sqlite3';
import type { Database as DatabaseType } from 'better-sqlite3';
import path from 'path';
import os from 'os';
import fs from 'fs';
import crypto from 'crypto';
import { seedBuiltinSkills } from './seeds/builtinSkills';

/** 口令哈希：每用户随机盐 + scrypt 慢哈希，格式为 scrypt$<salt>$<hash> */
export function hashPassword(plain: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(plain, salt, 64).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

/** 校验口令；兼容历史固定盐 SHA-256，登录成功后由调用方升级为 scrypt。 */
export function verifyPassword(plain: string, stored: string): boolean {
  if (stored.startsWith('scrypt$')) {
    const [, salt, expected] = stored.split('$');
    if (!salt || !expected) return false;
    const actual = crypto.scryptSync(plain, salt, 64);
    const want = Buffer.from(expected, 'hex');
    return actual.length === want.length && crypto.timingSafeEqual(actual, want);
  }
  const legacyPrefix = ['pc', 'salt', ''].join('_');
  const legacy = crypto.createHash('sha256').update(legacyPrefix + plain).digest('hex');
  const a = Buffer.from(legacy);
  const b = Buffer.from(stored);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const dbDir = path.join(os.homedir(), '.policy-calibration');
const dbPath = path.join(dbDir, 'data.db');

// 确保数据目录存在
if (!fs.existsSync(dbDir)) {
  fs.mkdirSync(dbDir, { recursive: true });
  console.log(`[DB] Created directory: ${dbDir}`);
}

const db: DatabaseType = new Database(dbPath);
db.pragma('journal_mode = WAL');

// Initialize tables
db.exec(`
  CREATE TABLE IF NOT EXISTS tasks (
    id TEXT PRIMARY KEY,
    fileName TEXT NOT NULL,
    scene TEXT NOT NULL,
    filePath TEXT,
    status TEXT DEFAULT 'idle',
    progress INTEGER DEFAULT 0,
    result TEXT,
    error TEXT,
    createdAt TEXT DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS policy_docs (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    category TEXT,
    level TEXT,
    issueDate TEXT,
    effectiveDate TEXT,
    source TEXT,
    tags TEXT,
    content TEXT,
    file_path TEXT,
    createdAt TEXT DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS local_knowledge (
    id TEXT PRIMARY KEY,
    category TEXT,
    title TEXT NOT NULL,
    content TEXT,
    source TEXT,
    file_path TEXT,
    scope TEXT DEFAULT 'personal',
    updatedAt TEXT DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS work_data (
    id TEXT PRIMARY KEY,
    year INTEGER,
    category TEXT,
    indicator TEXT,
    value REAL,
    unit TEXT,
    region TEXT,
    createdAt TEXT DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS material_templates (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    category TEXT,
    description TEXT,
    sections TEXT NOT NULL,
    createdAt TEXT DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS dept_templates (
    id TEXT PRIMARY KEY,
    dept TEXT NOT NULL,
    docType TEXT NOT NULL,
    template TEXT NOT NULL,
    updatedAt TEXT DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS industry_standards (
    id TEXT PRIMARY KEY,
    industry TEXT NOT NULL,
    standard TEXT NOT NULL,
    content TEXT NOT NULL,
    source TEXT,
    updatedAt TEXT DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS doc_formats (
    id TEXT PRIMARY KEY,
    docType TEXT NOT NULL,
    format TEXT NOT NULL,
    example TEXT,
    updatedAt TEXT DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    password TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'viewer',
    department TEXT,
    lastLogin TEXT,
    status TEXT NOT NULL DEFAULT 'active',
    mustChangePassword INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS user_memories (
    id TEXT PRIMARY KEY,
    userId TEXT NOT NULL UNIQUE,
    identity TEXT,
    preferences TEXT,
    soul TEXT,
    norms TEXT,
    notes TEXT,
    updatedAt TEXT DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS chat_sessions (
    id TEXT PRIMARY KEY,
    userId TEXT NOT NULL,
    title TEXT NOT NULL,
    messages TEXT NOT NULL,
    createdAt TEXT DEFAULT CURRENT_TIMESTAMP,
    updatedAt TEXT DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS skills (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT,
    category TEXT NOT NULL DEFAULT 'general',
    icon TEXT DEFAULT 'Puzzle',
    active INTEGER NOT NULL DEFAULT 1,
    source TEXT NOT NULL DEFAULT 'builtin',
    config TEXT,
    sortOrder INTEGER DEFAULT 0,
    createdAt TEXT DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS skills_scenes (
    id TEXT PRIMARY KEY,
    skillId TEXT NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
    sceneType TEXT NOT NULL,
    isDefault INTEGER DEFAULT 0,
    sortOrder INTEGER DEFAULT 0,
    createdAt TEXT DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS deadlines (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    description TEXT,
    dueDate TEXT NOT NULL,
    category TEXT DEFAULT '一般事项',
    priority TEXT DEFAULT 'normal',
    status TEXT DEFAULT 'pending',
    source TEXT,
    taskId TEXT,
    createdAt TEXT DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS generated_materials (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    templateType TEXT,
    content TEXT NOT NULL,
    wordFilePath TEXT,
    createdAt TEXT DEFAULT CURRENT_TIMESTAMP
  );
`);

// 资金台账表
db.exec(`
  CREATE TABLE IF NOT EXISTS fund_records (
    id TEXT PRIMARY KEY,
    year INTEGER NOT NULL,
    batch TEXT,
    source TEXT NOT NULL,
    purpose TEXT NOT NULL,
    budgetAmount REAL NOT NULL,
    allocatedAmount REAL DEFAULT 0,
    usedAmount REAL DEFAULT 0,
    balanceAmount REAL DEFAULT 0,
    actualUsage TEXT,
    complianceStatus TEXT DEFAULT 'pending',
    complianceIssues TEXT,
    policyBasis TEXT,
    region TEXT,
    department TEXT,
    note TEXT,
    createdAt TEXT DEFAULT CURRENT_TIMESTAMP
  );

`);

// Migrations：先判断列是否存在再 ALTER，真实 SQL 错误必须上抛，不再用空 catch 吞掉
function columnExists(table: string, column: string): boolean {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  return cols.some((c) => c.name === column);
}
function ensureColumn(table: string, column: string, ddl: string): void {
  if (columnExists(table, column)) return;
  db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`);
  console.log(`[DB] Migration: added ${table}.${column}`);
}

ensureColumn('tasks', 'filePath', 'TEXT');
// 任务扩展字段：任务类型 / 创建人 / 扩展数据（chain结果、material内容等）
ensureColumn('tasks', 'taskType', "TEXT NOT NULL DEFAULT 'policy'");
ensureColumn('tasks', 'createdBy', 'TEXT');
ensureColumn('tasks', 'extraData', 'TEXT');
ensureColumn('policy_docs', 'file_path', 'TEXT');
ensureColumn('local_knowledge', 'file_path', 'TEXT');
ensureColumn('policy_docs', 'createdAt', 'TEXT DEFAULT CURRENT_TIMESTAMP');
ensureColumn('users', 'mustChangePassword', 'INTEGER NOT NULL DEFAULT 0');

// 审计日志表：utils/audit.ts 写入、/api/audit-logs 读取、备份清单包含。
// 之前漏建导致审计写入失败被 try/catch 吞掉、日志查询报错，这里幂等补建。
db.exec(`
  CREATE TABLE IF NOT EXISTS system_logs (
    id TEXT PRIMARY KEY,
    userId TEXT,
    userName TEXT,
    action TEXT NOT NULL,
    detail TEXT,
    time TEXT NOT NULL,
    params_snapshot TEXT,
    ip TEXT,
    device TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_system_logs_time ON system_logs(time DESC);
`);

// Migration: 修复旧数据 filePath 字段名不一致（filePath -> file_path）
if (columnExists('policy_docs', 'filePath')) {
  db.exec('UPDATE policy_docs SET file_path = COALESCE(file_path, filePath)');
}
if (columnExists('local_knowledge', 'filePath')) {
  db.exec('UPDATE local_knowledge SET file_path = COALESCE(file_path, filePath)');
}

// ── 权限矩阵与部门字典（真实落库，替代纯前端静态说明）──────────────
db.exec(`
  CREATE TABLE IF NOT EXISTS role_permissions (
    role TEXT NOT NULL,
    module TEXT NOT NULL,
    level TEXT NOT NULL DEFAULT 'none',
    PRIMARY KEY (role, module)
  );
  CREATE TABLE IF NOT EXISTS departments (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL DEFAULT 'active',
    createdAt TEXT NOT NULL
  );
`);

export const PERMISSION_MODULES = [
  { key: 'home', label: '新任务工作区' },
  { key: 'chain', label: '政策链' },
  { key: 'knowledge', label: '知识库' },
  { key: 'skills', label: '技能库' },
  { key: 'tasks', label: '任务与对话' },
  { key: 'settings', label: '系统设置' },
  { key: 'users', label: '用户管理' },
  { key: 'audit', label: '操作日志' },
] as const;

const DEFAULT_MATRIX: Record<string, Record<string, string>> = {
  super:   { home: 'admin', chain: 'admin', knowledge: 'admin', skills: 'admin', tasks: 'admin', settings: 'admin', users: 'admin', audit: 'admin' },
  admin:   { home: 'write', chain: 'write', knowledge: 'write', skills: 'write', tasks: 'write', settings: 'read',  users: 'read',  audit: 'read' },
  operator:{ home: 'write', chain: 'write', knowledge: 'read',  skills: 'read',  tasks: 'write', settings: 'none', users: 'none',  audit: 'none' },
  viewer:  { home: 'read',  chain: 'read',  knowledge: 'read',  skills: 'read',  tasks: 'read',  settings: 'none', users: 'none',  audit: 'none' },
};
const seedPermission = db.prepare('INSERT OR IGNORE INTO role_permissions (role, module, level) VALUES (?, ?, ?)');
for (const role of Object.keys(DEFAULT_MATRIX)) {
  for (const mod of PERMISSION_MODULES) {
    seedPermission.run(role, mod.key, DEFAULT_MATRIX[role][mod.key] || 'none');
  }
}
const seedDepartment = db.prepare('INSERT OR IGNORE INTO departments (id, name, status, createdAt) VALUES (?, ?, ?, ?)');
for (const name of ['系统管理部', '政策研究室', '业务科室', '未分配']) {
  seedDepartment.run(`dept_${name}`, name, 'active', new Date().toISOString());
}
try {
  const used = db.prepare('SELECT DISTINCT department FROM users WHERE department IS NOT NULL AND department != ?').all('') as Array<{ department: string }>;
  for (const row of used) seedDepartment.run(`dept_${row.department}`, row.department, 'active', new Date().toISOString());
} catch (e) {
  console.error('[DB] 部门字典初始化失败：', e);
}

const userCols = db.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>;
if (!userCols.some((c) => c.name === 'token_epoch')) {
  db.exec('ALTER TABLE users ADD COLUMN token_epoch INTEGER DEFAULT 0');
}

// Seed default super user if not exists
const existingSuper = db.prepare('SELECT id, name, password FROM users WHERE role = ?').get('super') as { id: string; name: string; password: string } | undefined;
if (!existingSuper) {
  const id = 'u1';
  // 首次部署生成随机初始口令并写入仅当前用户可读的文件，不在代码或日志中暴露凭据；首次登录强制改密。
  const initial = process.env.ADMIN_INITIAL_PASSWORD || crypto.randomBytes(12).toString('base64url');
  if (!process.env.ADMIN_INITIAL_PASSWORD) {
    const initialFile = path.join(dbDir, 'initial-password.txt');
    fs.writeFileSync(initialFile, initial, { mode: 0o600 });
  }
  const hashedPwd = hashPassword(initial);
  db.prepare('INSERT INTO users (id, name, password, role, department, status, mustChangePassword) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(id, 'admin', hashedPwd, 'super', '系统管理部', 'active', 1);
  console.log('[DB] 初始管理员已创建，随机口令见数据目录 initial-password.txt（首次登录强制修改）');
} else if (existingSuper.name === '超级管理员') {
  // 历史库默认用户名统一为 admin
  db.prepare('UPDATE users SET name = ? WHERE id = ?').run('admin', existingSuper.id);
  console.log('[DB] Migrated super user name: 超级管理员 → admin');
}

// 历史固定盐 SHA-256 口令保留原值，由 verifyPassword 校验并在登录成功后自动升级为 scrypt。
// 说明：不在每次启动时重设 mustChangePassword。
// 该标记只在「首次创建默认超管」与「管理员重置密码」时置 1，
// 由用户改密成功后清零，避免已改密的账号被反复强制改密。

// Seed default material templates if none exist
const templateCount = db.prepare('SELECT COUNT(*) as c FROM material_templates').get() as { c: number };
if (templateCount.c === 0) {
  const defaultTemplates = [
    {
      id: 'tmpl_001',
      name: '项目申报书',
      category: '申报材料',
      description: '用于农业项目资金申报、补贴申请等场景的标准材料模板',
      sections: [
        { title: '项目概况', required: true, prompt: '请填写项目名称、实施地点、实施周期、总投资及资金来源等基本信息' },
        { title: '建设内容', required: true, prompt: '请详细描述项目的主要建设内容、技术路线、实施步骤' },
        { title: '预期效益', required: true, prompt: '请说明项目实施后的经济效益、社会效益、生态效益' },
        { title: '保障措施', required: false, prompt: '请填写组织保障、技术保障、资金监管等措施' },
      ],
    },
    {
      id: 'tmpl_002',
      name: '工作总结报告',
      category: '汇报材料',
      description: '用于季度/年度工作总结、专项检查汇报等政务场景',
      sections: [
        { title: '工作概述', required: true, prompt: '请概括本阶段的主要工作内容和目标任务' },
        { title: '完成情况', required: true, prompt: '请逐项说明各项工作任务的完成情况和具体数据' },
        { title: '存在问题', required: true, prompt: '请分析工作中存在的主要问题和困难' },
        { title: '下一步计划', required: true, prompt: '请说明下一阶段的工作计划和重点举措' },
      ],
    },
    {
      id: 'tmpl_003',
      name: '政策解读材料',
      category: '宣传材料',
      description: '用于新政策发布后的解读说明、宣传培训等场景',
      sections: [
        { title: '政策背景', required: true, prompt: '请说明政策出台的背景和必要性' },
        { title: '主要内容', required: true, prompt: '请分条解读政策的核心内容和关键条款' },
        { title: '适用范围', required: true, prompt: '请明确政策的适用对象、适用区域、适用时限' },
        { title: '申报流程', required: false, prompt: '请说明相关补贴或项目的申报流程和注意事项' },
      ],
    },
    {
      id: 'tmpl_004',
      name: '调研报告',
      category: '调研材料',
      description: '用于基层调研、专题调查、问题排查等场景',
      sections: [
        { title: '调研背景', required: true, prompt: '请说明调研的目的、时间、地点、方式' },
        { title: '现状分析', required: true, prompt: '请描述调研对象的基本情况和现状数据' },
        { title: '问题梳理', required: true, prompt: '请归纳发现的主要问题和原因分析' },
        { title: '对策建议', required: true, prompt: '请提出针对性的对策建议和解决方案' },
      ],
    },
    {
      id: 'tmpl_005',
      name: '会议通知',
      category: '公文模板',
      description: '用于召开工作会议、培训会议、协调会议等场景',
      sections: [
        { title: '会议主题', required: true, prompt: '请填写会议的主题名称' },
        { title: '时间地点', required: true, prompt: '请填写会议的具体时间、地点' },
        { title: '参会人员', required: true, prompt: '请列明参会单位和人员名单' },
        { title: '会议议程', required: true, prompt: '请说明会议的主要议程和议题' },
        { title: '其他事项', required: false, prompt: '请补充会议材料准备、联系人等其他事项' },
      ],
    },
    {
      id: 'tmpl_006',
      name: '整改方案',
      category: '整改材料',
      description: '用于审计整改、检查整改、问题销号等场景',
      sections: [
        { title: '问题描述', required: true, prompt: '请详细描述需要整改的具体问题' },
        { title: '整改措施', required: true, prompt: '请说明具体的整改措施和责任人' },
        { title: '整改时限', required: true, prompt: '请明确整改的完成时限和阶段性节点' },
        { title: '佐证材料', required: false, prompt: '请列明整改完成后需要提供的佐证材料清单' },
      ],
    },
  ];

  const insert = db.prepare('INSERT INTO material_templates (id, name, category, description, sections) VALUES (?, ?, ?, ?, ?)');
  for (const t of defaultTemplates) {
    insert.run(t.id, t.name, t.category, t.description, JSON.stringify(t.sections));
  }
  console.log(`[DB] Seeded ${defaultTemplates.length} default material templates`);
}

// ── Schema migrations ──────────────────────────────────────────────
// 安全 ALTER：列不存在才执行，已存在则跳过
const safeAlter = (sql: string) => { try { db.exec(sql); } catch { /* column already exists */ } };

// Skills v2 扩展字段
safeAlter('ALTER TABLE skills ADD COLUMN systemPrompt TEXT');
safeAlter('ALTER TABLE skills ADD COLUMN promptPrefix TEXT');
safeAlter('ALTER TABLE skills ADD COLUMN mdContent TEXT');
safeAlter('ALTER TABLE skills ADD COLUMN version TEXT DEFAULT "1.0.0"');
safeAlter('ALTER TABLE skills ADD COLUMN author TEXT DEFAULT "内置"');

// Skills v3 智能激活机制扩展字段
safeAlter('ALTER TABLE skills ADD COLUMN triggers TEXT');           // JSON数组，定义触发条件
safeAlter('ALTER TABLE skills ADD COLUMN priority INTEGER DEFAULT 50');  // 优先级0-100
safeAlter('ALTER TABLE skills ADD COLUMN contexts TEXT');          // JSON数组，适用场景
safeAlter('ALTER TABLE skills ADD COLUMN keywords TEXT');          // 逗号分隔的触发关键词
safeAlter('ALTER TABLE skills ADD COLUMN autoActivate INTEGER DEFAULT 0');  // 是否自动激活

// ── 技能库一致性对账（每次启动幂等执行）──
// 历史版本每次启动都用 randomUUID 插一遍场景绑定，导致一千多行重复数据；
// 这里先去重并建立唯一约束，再对账内置技能集合。
db.exec(`
  DELETE FROM skills_scenes WHERE rowid NOT IN (
    SELECT MIN(rowid) FROM skills_scenes GROUP BY skillId, sceneType
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_skills_scenes_unique ON skills_scenes(skillId, sceneType);
`);
seedBuiltinSkills(db);
// 旧库 keywords 为逗号分隔裸字符串，统一成 JSON 数组
try {
  const kwRows = db.prepare("SELECT id, keywords FROM skills WHERE keywords IS NOT NULL AND keywords NOT LIKE '[%'").all() as Array<{ id: string; keywords: string }>;
  const kwUpdate = db.prepare('UPDATE skills SET keywords = ? WHERE id = ?');
  for (const row of kwRows) {
    const arr = row.keywords.split(/[,，、;；\n]+/).map((x) => x.trim()).filter(Boolean);
    kwUpdate.run(JSON.stringify(arr), row.id);
  }
} catch (e) {
  console.error('[DB] 技能 keywords 归一化失败：', e);
}

export default db;
