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

function ensureColumn(table: string, name: string, definition: string, fallback: string): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${definition}`);
  db.exec(`UPDATE ${table} SET ${name} = '${fallback}' WHERE ${name} IS NULL`);
}

ensureColumn('work_data', 'scope', "TEXT DEFAULT 'public'", 'public');
ensureColumn('work_data', 'owner_id', 'TEXT', '');
ensureColumn('work_data', 'owner_dept', 'TEXT', '');

function scopeClause(req: express.Request): { sql: string; params: unknown[] } {
  const scope = String(req.query.scope || '');
  if (scope === 'personal') return { sql: " WHERE (scope = 'personal' OR scope IS NULL) AND (owner_id = ? OR owner_id IS NULL OR owner_id = '')", params: [actor(req).id] };
  if (scope === 'dept') return { sql: " WHERE (scope = 'dept' OR scope IS NULL) AND (owner_dept = ? OR owner_dept IS NULL OR owner_dept = '')", params: [actor(req).department] };
  if (scope === 'public') return { sql: " WHERE scope = 'public'", params: [] };
  return { sql: '', params: [] };
}

router.get('/', (req, res) => {
  const clause = scopeClause(req);
  res.json(db.prepare(`SELECT * FROM work_data${clause.sql} ORDER BY year DESC`).all(...clause.params));
});

router.post('/', (req, res) => {
  const id = uuidv4();
  const { year, category, indicator, value, unit, region, scope } = req.body;
  const a = actor(req);
  const finalScope = ['public', 'dept', 'personal'].includes(scope) ? scope : 'public';
  db.prepare(
    'INSERT INTO work_data (id, year, category, indicator, value, unit, region, scope, owner_id, owner_dept) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(id, year, category, indicator, value, unit, region, finalScope, a.id, a.department);
  try {
    upsertFts('work_data', id, `${year || ''} ${indicator || ''}`, `${category || ''} ${value || ''} ${unit || ''} ${region || ''}`);
  } catch (e) {
    db.prepare('DELETE FROM work_data WHERE id = ?').run(id);
    console.error('[Knowledge] 工作数据索引写入失败：', e);
    res.status(500).json({ error: '全文索引写入失败，已撤销本次新增' });
    return;
  }
  const op = operatorFromReq(req);
  writeAudit({ userId: op?.userId, action: 'knowledge_create', detail: `新增工作数据：${indicator || ''}`, paramsSnapshot: { id, scope: finalScope } });
  res.json({ id });
});

router.delete('/:id', (req, res) => {
  const result = db.prepare('DELETE FROM work_data WHERE id = ?').run(req.params.id);
  if (result.changes === 0) { res.status(404).json({ error: '工作数据不存在' }); return; }
  try { removeFts('work_data', req.params.id); } catch (e) {
    console.error('[Knowledge] 工作数据索引清理失败：', e);
  }
  const op = operatorFromReq(req);
  writeAudit({ userId: op?.userId, action: 'knowledge_create', detail: `删除工作数据：${req.params.id}` });
  res.json({ success: true });
});

export default router;
