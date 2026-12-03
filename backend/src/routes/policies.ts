import express, { Router } from 'express';
import db from '../db';
import { v4 as uuidv4 } from 'uuid';
import { upsertFts, removeFts } from '../utils/kbIndex';
import { writeAudit, operatorFromReq } from '../utils/audit';

const router = Router();

interface Actor { id: string; department: string }

function actor(req: express.Request): Actor {
  const u = (req as express.Request & { authUser?: { id: string; department?: string } }).authUser;
  return { id: u?.id || '', department: u?.department || '' };
}

function scopeClause(req: express.Request): { sql: string; params: unknown[] } {
  const scope = String(req.query.scope || '');
  if (scope === 'personal') return { sql: " WHERE (scope = 'personal' OR scope IS NULL) AND (owner_id = ? OR owner_id IS NULL OR owner_id = '')", params: [actor(req).id] };
  if (scope === 'dept') return { sql: " WHERE (scope = 'dept' OR scope IS NULL) AND (owner_dept = ? OR owner_dept IS NULL OR owner_dept = '')", params: [actor(req).department] };
  if (scope === 'public') return { sql: " WHERE scope = 'public'", params: [] };
  return { sql: '', params: [] };
}

/** 后端返回与前端 PolicyDoc 一致的字段：tags 为数组，filePath 为 camelCase */
function normalize(row: Record<string, unknown>): Record<string, unknown> {
  let tags: string[] = [];
  try {
    const parsed: unknown = JSON.parse(String(row.tags || '[]'));
    if (Array.isArray(parsed)) tags = parsed.filter((x): x is string => typeof x === 'string');
  } catch { tags = []; }
  const { file_path, ...rest } = row;
  return { ...rest, tags, filePath: file_path || null };
}

router.get('/', (req, res) => {
  const clause = scopeClause(req);
  const rows = db.prepare(`SELECT * FROM policy_docs${clause.sql} ORDER BY createdAt DESC`).all(...clause.params) as Array<Record<string, unknown>>;
  res.json(rows.map(normalize));
});

router.post('/', (req, res) => {
  const id = uuidv4();
  const { title, category, level, issueDate, effectiveDate, source, tags, content, filePath, scope } = req.body;
  const a = actor(req);
  const finalScope = ['public', 'dept', 'personal'].includes(scope) ? scope : 'public';
  db.prepare(
    'INSERT INTO policy_docs (id, title, category, level, issueDate, effectiveDate, source, tags, content, file_path, scope, owner_id, owner_dept) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(id, title, category, level, issueDate, effectiveDate, source, JSON.stringify(Array.isArray(tags) ? tags : []), content || null, filePath || null,
    finalScope, a.id, a.department);
  try {
    upsertFts('policy', id, String(title || ''), String(content || ''));
  } catch (e) {
    db.prepare('DELETE FROM policy_docs WHERE id = ?').run(id);
    console.error('[Knowledge] 政策文件索引写入失败：', e);
    res.status(500).json({ error: '全文索引写入失败，已撤销本次新增' });
    return;
  }
  const op = operatorFromReq(req);
  writeAudit({ userId: op?.userId, action: 'knowledge_create', detail: `新增政策文件：${title || ''}`, paramsSnapshot: { id, scope: finalScope } });
  res.json({ id });
});

router.delete('/:id', (req, res) => {
  const result = db.prepare('DELETE FROM policy_docs WHERE id = ?').run(req.params.id);
  if (result.changes === 0) { res.status(404).json({ error: '政策文件不存在' }); return; }
  try { removeFts('policy', req.params.id); } catch (e) {
    console.error('[Knowledge] 政策文件索引清理失败：', e);
  }
  const op = operatorFromReq(req);
  writeAudit({ userId: op?.userId, action: 'knowledge_create', detail: `删除政策文件：${req.params.id}` });
  res.json({ success: true });
});

export default router;
