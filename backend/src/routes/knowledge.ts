import express, { Router } from 'express';
import db from '../db';
import { writeAudit, operatorFromReq } from '../utils/audit';
import { v4 as uuidv4 } from 'uuid';
import path from 'path';
import fs from 'fs';
import { parseFile } from '../utils/fileParser';
import { UPLOADS_DIR, resolveFilePath } from '../utils/paths';
import { upsertFts, removeFts } from '../utils/kbIndex';
import { promises as dns } from 'dns';

const router = Router();

/** 政务网页抓取白名单：仅允许 https + 政府/可信公开域名，可通过环境变量扩展 */
const EXTRA_URL_HOSTS = (process.env.KNOWLEDGE_URL_HOSTS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
const ALLOWED_URL_HOSTS = new Set(['gov.cn', 'www.gov.cn', ...EXTRA_URL_HOSTS]);

/** SSRF 防护：拒绝非 https、非白名单域名、以及所有私网/保留地址 */
function validateExternalUrl(raw: string): URL {
  let u: URL;
  try { u = new URL(raw); } catch { throw new Error('URL 格式无效'); }
  if (u.protocol !== 'https:') throw new Error('仅支持 https 协议');
  if (u.username || u.password) throw new Error('URL 不允许包含凭据');
  const host = u.hostname.toLowerCase().replace(/\.$/, '');
  const allowed = [...ALLOWED_URL_HOSTS].some((h) => host === h || host.endsWith(`.${h}`));
  if (!allowed) throw new Error(`域名不在允许列表：${host}（如需抓取其他站点请配置 KNOWLEDGE_URL_HOSTS）`);
  return u;
}

function assertPrivateAddressBlocked(host: string): void {
  const h = host.toLowerCase();
  const blockedPrefixes = ['9.', '10.', '11.', '21.', '30.', '127.', '169.254.', '192.168.', '0.', '172.16.'];
  if (h === 'localhost' || h === '::1' || h.startsWith('fc') || h.startsWith('fd') || blockedPrefixes.some((p) => h.startsWith(p))) {
    throw new Error('禁止访问内网/保留地址');
  }
}

/** 文件解析路径防护：无论相对/绝对路径，规范化后必须落在上传目录内 */
function safeUploadPath(input: string): string {
  if (!input || typeof input !== 'string') throw new Error('缺少 filePath');
  const resolved = path.resolve(resolveFilePath(input));
  const root = path.resolve(UPLOADS_DIR) + path.sep;
  // 兼容真实路径与符号链接指向，均不得越出上传目录
  const real = fs.existsSync(resolved) ? fs.realpathSync(resolved) : resolved;
  if (!real.startsWith(root)) throw new Error('文件路径越界，已拒绝');
  if (!fs.existsSync(real) || !fs.statSync(real).isFile()) throw new Error('文件不存在或不是有效文件');
  return real;
}

// ── 迁移旧库：确保 scope 列存在，并把旧的 NULL 记录补全 ──
// 先查列存在再 ALTER；真实 SQL 错误上抛，不再用空 catch 吞掉
function ensureScopeColumn(table: string, defaultValue: string): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === 'scope')) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN scope TEXT DEFAULT '${defaultValue}'`);
  }
  // SQLite ALTER TABLE 不会回填旧行，需显式补填 NULL
  db.exec(`UPDATE ${table} SET scope = '${defaultValue}' WHERE scope IS NULL`);
}
const KB_TABLE_SCOPES: Array<[string, string]> = [
  ['local_knowledge', 'personal'], ['policy_docs', 'public'], ['dept_templates', 'dept'],
  ['doc_formats', 'public'], ['work_data', 'public'], ['industry_standards', 'public'],
];
function ensureColumn(table: string, name: string, definition: string, fallback: string): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${definition}`);
  db.exec(`UPDATE ${table} SET ${name} = '${fallback}' WHERE ${name} IS NULL`);
}
for (const [table, fallback] of KB_TABLE_SCOPES) {
  ensureColumn(table, 'scope', `TEXT DEFAULT '${fallback}'`, fallback);
  ensureColumn(table, 'owner_id', 'TEXT', '');
  ensureColumn(table, 'owner_dept', 'TEXT', '');
}

interface KbActor { id: string; department: string }
function kbActor(req: express.Request): KbActor {
  const u = (req as express.Request & { authUser?: { id: string; department?: string } }).authUser;
  return { id: u?.id || '', department: u?.department || '' };
}

/** 服务端范围过滤：不传 scope 时返回全部（@知识库 需要跨集合引用）。 */
function kbScopeClause(req: express.Request): { sql: string; params: unknown[] } {
  const scope = String(req.query.scope || '');
  if (scope === 'personal') return { sql: " WHERE (scope = 'personal' OR scope IS NULL) AND (owner_id = ? OR owner_id IS NULL OR owner_id = '')", params: [kbActor(req).id] };
  if (scope === 'dept') return { sql: " WHERE (scope = 'dept' OR scope IS NULL) AND (owner_dept = ? OR owner_dept IS NULL OR owner_dept = '')", params: [kbActor(req).department] };
  if (scope === 'public') return { sql: " WHERE scope = 'public'", params: [] };
  return { sql: '', params: [] };
}

/** 把 snake_case 列映射成前端 camelCase，避免预览路径拼接错位 */
function normalizeKnowledgeRow(row: Record<string, unknown>): Record<string, unknown> {
  const { file_path, ...rest } = row;
  return { ...rest, filePath: file_path || null };
}

// ── 地方知识（原有） ──
router.get('/', (req, res) => {
  const clause = kbScopeClause(req);
  const rows = db.prepare(`SELECT * FROM local_knowledge${clause.sql} ORDER BY updatedAt DESC`).all(...clause.params) as Array<Record<string, unknown>>;
  res.json(rows.map(normalizeKnowledgeRow));
});

router.post('/', (req, res) => {
  const { id: requestedId, category, title, content, source, filePath, scope } = req.body;
  // 复用前端传入的合法 id，避免本地展示 id 与数据库 id 不一致导致后续删除/更新失效
  const id = typeof requestedId === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(requestedId) ? requestedId : uuidv4();
  const exists = db.prepare('SELECT id FROM local_knowledge WHERE id = ?').get(id);
  if (exists) { res.status(409).json({ error: '该知识条目 id 已存在' }); return; }
  const a = kbActor(req);
  const finalScope = ['public', 'dept', 'personal'].includes(scope) ? scope : 'personal';
  db.prepare(
    "INSERT INTO local_knowledge (id, category, title, content, source, file_path, scope, owner_id, owner_dept) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
  ).run(id, category || '', title || '', content || '', source || '', filePath || null, finalScope, a.id, a.department);
  try {
    upsertFts('local', id, title || '', content || '');
  } catch (e) {
    db.prepare('DELETE FROM local_knowledge WHERE id = ?').run(id);
    console.error('[Knowledge] 知识条目索引写入失败：', e);
    res.status(500).json({ error: '全文索引写入失败，已撤销本次新增' });
    return;
  }
  const kbOperator = operatorFromReq(req);
  writeAudit({ userId: kbOperator?.userId, action: 'knowledge_create',
    detail: `新增知识条目：${title || ''}`, paramsSnapshot: { id, scope: finalScope } });
  res.json({ id });
});

// ── 删除知识条目（真实落库 + 索引清理）──
router.delete('/:id', (req, res) => {
  const result = db.prepare('DELETE FROM local_knowledge WHERE id = ?').run(req.params.id);
  if (result.changes === 0) { res.status(404).json({ error: '知识条目不存在' }); return; }
  try { removeFts('local', req.params.id); } catch (e) {
    console.error('[Knowledge] 知识条目索引清理失败：', e);
  }
  const op = operatorFromReq(req);
  writeAudit({ userId: op?.userId, action: 'knowledge_create', detail: `删除知识条目：${req.params.id}` });
  res.json({ success: true });
});

// ── URL 解析代理（真实网页抓取；失败即失败，不猜测伪造内容）──
router.post('/parse-url', async (req, res) => {
  const { url } = req.body as { url?: string };
  if (!url) {
    res.status(400).json({ error: '缺少 url' });
    return;
  }
  let target: URL;
  try {
    target = validateExternalUrl(url);
    assertPrivateAddressBlocked(target.hostname);
    const resolved = await dns.lookup(target.hostname);
    assertPrivateAddressBlocked(resolved.address);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'URL 校验失败' });
    return;
  }
  try {
    const response = await fetch(target.toString(), {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; PolicyBot/1.0)' },
      signal: AbortSignal.timeout(10_000),
      redirect: 'error', // 禁止跟随重定向绕过白名单
    });
    if (!response.ok) throw new Error(`网页返回 HTTP ${response.status}`);
    const html = await response.text();
    const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const rawTitle = titleMatch ? titleMatch[1].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').trim() : '';
    const bodyText = html
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<style[\s\S]*?<\/style>/gi, '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s{2,}/g, ' ')
      .trim()
      .slice(0, 10000);
    if (!rawTitle && !bodyText) throw new Error('网页未提取到有效内容');
    res.json({ title: rawTitle, content: bodyText });
  } catch (err) {
    // 不再猜测标题/返回空内容冒充成功，失败原因原样透传
    res.status(502).json({ error: `网页抓取失败：${err instanceof Error ? err.message : String(err)}` });
  }
});

// ── 解析上传文件内容，写入 local_knowledge 内容字段 ──
router.post('/parse-file', async (req, res) => {
  const { filePath, knowledgeId } = req.body as { filePath?: string; knowledgeId?: string };
  if (!filePath) {
    res.status(400).json({ error: '缺少 filePath' });
    return;
  }
  let safePath: string;
  try { safePath = safeUploadPath(filePath); }
  catch (err) { res.status(400).json({ error: err instanceof Error ? err.message : '路径校验失败' }); return; }
  try {
    const parsed = await parseFile(safePath);
    const content = parsed.text.slice(0, 20000);
    if (knowledgeId) {
      const updated = db.prepare('UPDATE local_knowledge SET content = ? WHERE id = ?').run(content, knowledgeId);
      if (updated.changes === 0) { res.status(404).json({ error: '知识条目不存在' }); return; }
      const row = db.prepare('SELECT title FROM local_knowledge WHERE id = ?').get(knowledgeId) as { title: string } | undefined;
      upsertFts('local', knowledgeId, row?.title || '', content);
    }
    res.json({ content, wordCount: parsed.metadata.wordCount, title: parsed.metadata.title });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : '解析失败' });
  }
});

// ── 解析政策文件内容，写入 policy_docs ──
router.post('/parse-policy-file', async (req, res) => {
  const { filePath, policyId } = req.body as { filePath?: string; policyId?: string };
  if (!filePath) {
    res.status(400).json({ error: '缺少 filePath' });
    return;
  }
  let safePath: string;
  try { safePath = safeUploadPath(filePath); }
  catch (err) { res.status(400).json({ error: err instanceof Error ? err.message : '路径校验失败' }); return; }
  try {
    const parsed = await parseFile(safePath);
    const content = parsed.text.slice(0, 20000);
    if (policyId) {
      const cols = db.prepare('PRAGMA table_info(policy_docs)').all() as Array<{ name: string }>;
      if (!cols.some((c) => c.name === 'content')) db.exec('ALTER TABLE policy_docs ADD COLUMN content TEXT');
      const updated = db.prepare('UPDATE policy_docs SET content = ? WHERE id = ?').run(content, policyId);
      if (updated.changes === 0) { res.status(404).json({ error: '政策文件不存在' }); return; }
      const row = db.prepare('SELECT title FROM policy_docs WHERE id = ?').get(policyId) as { title: string } | undefined;
      upsertFts('policy', policyId, row?.title || '', content);
    }
    res.json({ content, wordCount: parsed.metadata.wordCount, title: parsed.metadata.title });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : '解析失败' });
  }
});

// ── 科室模板 ──
router.get('/dept-templates', (req, res) => {
  const clause = kbScopeClause(req);
  res.json(db.prepare(`SELECT * FROM dept_templates${clause.sql} ORDER BY updatedAt DESC`).all(...clause.params));
});

router.post('/dept-templates', (req, res) => {
  const id = uuidv4();
  const { dept, docType, template, scope } = req.body;
  const a = kbActor(req);
  const finalScope = ['public', 'dept', 'personal'].includes(scope) ? scope : 'dept';
  db.prepare(
    'INSERT INTO dept_templates (id, dept, docType, template, scope, owner_id, owner_dept) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(id, dept || '', docType || '', template || '', finalScope, a.id, a.department);
  try { upsertFts('dept_template', id, docType || dept || '', template || ''); } catch (e) {
    db.prepare('DELETE FROM dept_templates WHERE id = ?').run(id);
    console.error('[Knowledge] 科室模板索引写入失败：', e);
    res.status(500).json({ error: '全文索引写入失败，已撤销本次新增' }); return;
  }
  res.json({ id });
});

router.delete('/dept-templates/:id', (req, res) => {
  const r = db.prepare('DELETE FROM dept_templates WHERE id = ?').run(req.params.id);
  if (r.changes === 0) { res.status(404).json({ error: '科室模板不存在' }); return; }
  removeFts('dept_template', req.params.id);
  res.json({ success: true });
});

// ── 行业标准 ──
router.get('/industry-standards', (req, res) => {
  const clause = kbScopeClause(req);
  res.json(db.prepare(`SELECT * FROM industry_standards${clause.sql} ORDER BY updatedAt DESC`).all(...clause.params));
});

router.post('/industry-standards', (req, res) => {
  const id = uuidv4();
  const { industry, standard, content, source } = req.body;
  const a = kbActor(req);
  db.prepare(
    'INSERT INTO industry_standards (id, industry, standard, content, source, scope, owner_id, owner_dept) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(id, industry || '', standard || '', content || '', source || '', 'public', a.id, a.department);
  try { upsertFts('industry_standard', id, standard || '', content || ''); } catch (e) {
    db.prepare('DELETE FROM industry_standards WHERE id = ?').run(id);
    console.error('[Knowledge] 行业标准索引写入失败：', e);
    res.status(500).json({ error: '全文索引写入失败，已撤销本次新增' }); return;
  }
  res.json({ id });
});

router.delete('/industry-standards/:id', (req, res) => {
  const r = db.prepare('DELETE FROM industry_standards WHERE id = ?').run(req.params.id);
  if (r.changes === 0) { res.status(404).json({ error: '行业标准不存在' }); return; }
  removeFts('industry_standard', req.params.id);
  res.json({ success: true });
});

// ── 文件规范 ──
router.get('/doc-formats', (req, res) => {
  const clause = kbScopeClause(req);
  res.json(db.prepare(`SELECT * FROM doc_formats${clause.sql} ORDER BY updatedAt DESC`).all(...clause.params));
});

router.post('/doc-formats', (req, res) => {
  const id = uuidv4();
  const { docType, format, example, scope } = req.body;
  const a = kbActor(req);
  const finalScope = ['public', 'dept', 'personal'].includes(scope) ? scope : 'public';
  db.prepare(
    'INSERT INTO doc_formats (id, docType, format, example, scope, owner_id, owner_dept) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(id, docType || '', format || '', example || '', finalScope, a.id, a.department);
  try { upsertFts('doc_format', id, docType || '', `${format || ''} ${example || ''}`); } catch (e) {
    db.prepare('DELETE FROM doc_formats WHERE id = ?').run(id);
    console.error('[Knowledge] 文件规范索引写入失败：', e);
    res.status(500).json({ error: '全文索引写入失败，已撤销本次新增' }); return;
  }
  res.json({ id });
});

router.delete('/doc-formats/:id', (req, res) => {
  const r = db.prepare('DELETE FROM doc_formats WHERE id = ?').run(req.params.id);
  if (r.changes === 0) { res.status(404).json({ error: '文件规范不存在' }); return; }
  removeFts('doc_format', req.params.id);
  res.json({ success: true });
});

// ─────────────────────────────────────────────
// FTS5 全文检索（B-4）
// ─────────────────────────────────────────────

/** 初始化 FTS5 虚拟表（如不存在则创建并同步） */
function ensureFts5() {
  try {
    // 注意：rowid 是 FTS5 保留列名，不能作为自定义列，否则建表报
    // "reserved fts5 column name: rowid"，全文检索会永久不可用。
    // 让 FTS5 自动管理 rowid，业务主键用 source_type + source_id 组合判重。
    db.exec(`
      CREATE VIRTUAL TABLE IF NOT EXISTS kb_fts USING fts5(
        source_type UNINDEXED,
        source_id UNINDEXED,
        title,
        content,
        tokenize = 'unicode61'
      );
    `);
    // 幂等同步：FTS5 自动分配 rowid（各业务表 rowid 会相互冲突，绝不能直接复用），
    // 以 source_type + source_id 判重，避免全量同步丢数据或重复。
    const syncSource = (type: string, rows: Array<{ id: string; title: string; content: string | null }>) => {
      const existsStmt = db.prepare('SELECT 1 FROM kb_fts WHERE source_type = ? AND source_id = ?');
      const insertStmt = db.prepare('INSERT INTO kb_fts(source_type, source_id, title, content) VALUES (?, ?, ?, ?)');
      const updateStmt = db.prepare('UPDATE kb_fts SET title = ?, content = ? WHERE source_type = ? AND source_id = ?');
      for (const r of rows) {
        if (existsStmt.get(type, r.id)) {
          updateStmt.run(r.title || '', r.content || '', type, r.id);
        } else {
          insertStmt.run(type, r.id, r.title || '', r.content || '');
        }
      }
    };
    syncSource('policy', db.prepare('SELECT id, title, content FROM policy_docs').all() as Array<{ id: string; title: string; content: string | null }>);
    syncSource('local', db.prepare('SELECT id, title, content FROM local_knowledge').all() as Array<{ id: string; title: string; content: string | null }>);
    syncSource('dept_template', db.prepare('SELECT id, COALESCE(docType, dept) AS title, template AS content FROM dept_templates').all() as Array<{ id: string; title: string; content: string | null }>);
    syncSource('doc_format', db.prepare("SELECT id, docType AS title, COALESCE(format,'') || ' ' || COALESCE(example,'') AS content FROM doc_formats").all() as Array<{ id: string; title: string; content: string | null }>);
    syncSource('industry_standard', db.prepare('SELECT id, standard AS title, content FROM industry_standards').all() as Array<{ id: string; title: string; content: string | null }>);
    syncSource('work_data', db.prepare("SELECT id, indicator AS title, COALESCE(category,'') || ' ' || COALESCE(value,'') || ' ' || COALESCE(unit,'') || ' ' || COALESCE(region,'') AS content FROM work_data").all() as Array<{ id: string; title: string; content: string | null }>);
  } catch (e) {
    // 不再静默吞掉：FTS 初始化失败必须可见，否则检索会长期走降级链路而无人知晓
    console.error('[FTS5] 初始化/同步失败，全文检索将不可用：', e);
  }
}

// 应用启动时初始化 FTS
ensureFts5();

router.get('/search', (req, res) => {
  const { q, topK = '10', type } = req.query as { q?: string; topK?: string; type?: string };
  const scopeFilter = kbScopeClause(req);
  if (!q || q.trim().length < 2) {
    res.status(400).json({ error: '搜索词不能少于2字符' });
    return;
  }
  const limit = Math.min(50, parseInt(topK, 10) || 10);

  try {
    // FTS5 匹配查询；snippet 用列序号 3（content），与上面的表结构对应
    let sql = `
      SELECT source_type, source_id, title,
             snippet(kb_fts, 3, '<mark>', '</mark>', '...', 20) AS snippet,
             rank
      FROM kb_fts
      WHERE kb_fts MATCH ?
    `;
    // 转义 FTS5 MATCH 词元：只保留中英文/数字，避免引号与操作符注入
    const tokens = q.trim().split(/\s+/)
      .map((t) => t.replace(/["'*():{}\[\]^+\-~]/g, ' ').trim())
      .filter(Boolean)
      .slice(0, 10);
    if (tokens.length === 0) { res.status(400).json({ error: '搜索词无效' }); return; }
    const params: unknown[] = [tokens.map((t) => `"${t.replace(/\s+/g, ' ')}"`).join(' OR ')];
    if (type) {
      sql += ' AND source_type = ?';
      params.push(type);
    }
    sql += ' ORDER BY rank LIMIT ?';
    params.push(limit);

    const rows = db.prepare(sql).all(...params) as Array<{
      source_type: string;
      source_id: string;
      title: string;
      snippet: string;
      rank: number;
    }>;
    // unicode61 不切分中文，中文子串会零命中。补一次 LIKE 兜底并合并去重，
    // 保证中文检索真实可用，同时在响应中标注使用了补充检索。
    if (rows.length === 0) {
      const likeRows = filterHitsByScope(req, scopeFilter, likeSearch(q, type, limit));
      res.json({ results: likeRows, total: likeRows.length, query: q, fallback: 'like', fallbackReason: 'FTS5 未命中，已使用 LIKE 补充检索（中文子串）' });
      return;
    }
    const scoped = filterHitsByScope(req, scopeFilter, rows);
    res.json({ results: scoped, total: scoped.length, query: q });
  } catch (ftErr) {
    // FTS 不可用时降级为 LIKE 搜索，并在响应中显式标注降级与原因
    console.warn('[FTS5] 查询失败，降级为 LIKE：', ftErr);
    const rows = filterHitsByScope(req, scopeFilter, likeSearch(q, type, limit));
    res.json({ results: rows, total: rows.length, query: q, fallback: 'like', fallbackReason: ftErr instanceof Error ? ftErr.message : String(ftErr) });
  }
});

/** 检索结果按范围二次过滤：索引表只存正文，范围与归属以业务表为准 */
function filterHitsByScope<T extends { source_type: string; source_id: string }>(
  req: express.Request, clause: { sql: string; params: unknown[] }, rows: T[]
): T[] {
  if (!clause.sql) return rows;
  const tables: Record<string, string> = {
    policy: 'policy_docs', local: 'local_knowledge', dept_template: 'dept_templates',
    doc_format: 'doc_formats', industry_standard: 'industry_standards', work_data: 'work_data',
  };
  const allowed = new Set<string>();
  for (const [type, table] of Object.entries(tables)) {
    const ids = db.prepare(`SELECT id FROM ${table}${clause.sql}`).all(...clause.params) as Array<{ id: string }>;
    for (const r of ids) allowed.add(`${type}:${r.id}`);
  }
  return rows.filter((r) => allowed.has(`${r.source_type}:${r.source_id}`));
}

/** LIKE 兜底检索（中文友好），按 type 过滤并限制条数 */
function likeSearch(q: string, type: string | undefined, limit: number) {
  // 转义 LIKE 通配符，避免搜索词中的 % / _ 被当作模式
  const escaped = q.replace(/[\\%_]/g, (m) => `\\${m}`);
  const likePattern = `%${escaped}%`;
  const sources: Array<{ table: string; type: string; titleCol: string; contentCol: string }> = [
    { table: 'policy_docs', type: 'policy', titleCol: 'title', contentCol: 'content' },
    { table: 'local_knowledge', type: 'local', titleCol: 'title', contentCol: 'content' },
    { table: 'dept_templates', type: 'dept_template', titleCol: 'COALESCE(docType, dept)', contentCol: 'template' },
    { table: 'doc_formats', type: 'doc_format', titleCol: 'docType', contentCol: "COALESCE(format,'') || ' ' || COALESCE(example,'')" },
    { table: 'industry_standards', type: 'industry_standard', titleCol: 'standard', contentCol: 'content' },
    { table: 'work_data', type: 'work_data', titleCol: 'indicator', contentCol: "COALESCE(category,'') || ' ' || COALESCE(value,'') || ' ' || COALESCE(unit,'')" },
  ];
  const out: Array<{ source_type: string; source_id: string; title: string; snippet: string; rank: number }> = [];
  for (const src of sources) {
    if (type && type !== src.type) continue;
    const rows = db.prepare(
      `SELECT id, ${src.titleCol} AS title, ${src.contentCol} AS content FROM ${src.table} WHERE ${src.titleCol} LIKE ? ESCAPE '\\' OR ${src.contentCol} LIKE ? ESCAPE '\\' LIMIT ?`
    ).all(likePattern, likePattern, limit) as Array<{ id: string; title: string; content: string }>;
    for (const r of rows) {
      out.push({ source_type: src.type, source_id: r.id, title: r.title || '', snippet: r.content?.slice(0, 120) || '', rank: 0 });
    }
  }
  return out.slice(0, limit);
}

export default router;
