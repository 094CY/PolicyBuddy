import { Router } from 'express';
import { randomUUID } from 'crypto';
import db, { PERMISSION_MODULES } from '../db';
import { writeAudit, operatorFromReq } from '../utils/audit';

const router = Router();
const VALID_ROLES = new Set(['super', 'admin', 'operator', 'viewer']);
const VALID_LEVELS = new Set(['none', 'read', 'write', 'admin']);

function requireSuper(req: { headers?: Record<string, unknown> }): boolean {
  const op = operatorFromReq(req);
  if (!op) return false;
  const row = db.prepare('SELECT role FROM users WHERE id = ? AND status = ?').get(op.userId, 'active') as { role: string } | undefined;
  return row?.role === 'super';
}

/** 角色 × 模块权限矩阵、权限级别、部门字典（设置页真实数据源） */
router.get('/', (_req, res) => {
  const matrix = db.prepare('SELECT role, module, level FROM role_permissions').all();
  const departments = db.prepare("SELECT id, name, status FROM departments WHERE status = 'active' ORDER BY createdAt").all();
  res.json({
    roles: [
      { value: 'super', label: '超级管理员' },
      { value: 'admin', label: '管理员' },
      { value: 'operator', label: '操作员' },
      { value: 'viewer', label: '浏览者' },
    ],
    modules: PERMISSION_MODULES,
    levels: [
      { value: 'none', label: '无权限' },
      { value: 'read', label: '只读' },
      { value: 'write', label: '可编辑' },
      { value: 'admin', label: '可管理' },
    ],
    matrix,
    departments,
  });
});

/** 修改单个权限开关（仅超级管理员），写审计并带前后值 */
router.put('/', (req, res) => {
  if (!requireSuper(req)) { res.status(403).json({ error: '仅超级管理员可修改权限' }); return; }
  const { role, module, level } = req.body as { role?: string; module?: string; level?: string };
  if (!role || !VALID_ROLES.has(role) || !module || !PERMISSION_MODULES.some((m) => m.key === module) || !level || !VALID_LEVELS.has(level)) {
    res.status(400).json({ error: '角色、模块或权限级别不合法' }); return;
  }
  const previous = db.prepare('SELECT level FROM role_permissions WHERE role = ? AND module = ?').get(role, module) as { level: string } | undefined;
  db.prepare(`INSERT INTO role_permissions (role, module, level) VALUES (?, ?, ?)
              ON CONFLICT(role, module) DO UPDATE SET level = excluded.level`).run(role, module, level);
  const op = operatorFromReq(req);
  writeAudit({
    userId: op?.userId, action: 'permission_update',
    detail: `权限变更：${role} / ${module} → ${level}`,
    paramsSnapshot: { role, module, from: previous?.level || 'none', to: level },
  });
  res.json({ success: true, role, module, level });
});

/** 部门字典：新增（仅超级管理员） */
router.post('/departments', (req, res) => {
  if (!requireSuper(req)) { res.status(403).json({ error: '仅超级管理员可管理部门' }); return; }
  const name = String((req.body as { name?: string })?.name || '').trim();
  if (!name || name.length > 30) { res.status(400).json({ error: '部门名称需为 1–30 字' }); return; }
  const exists = db.prepare('SELECT id FROM departments WHERE name = ?').get(name) as { id: string } | undefined;
  if (exists) { res.status(400).json({ error: '部门已存在' }); return; }
  const id = `dept_${randomUUID().slice(0, 8)}`;
  db.prepare('INSERT INTO departments (id, name, status, createdAt) VALUES (?, ?, ?, ?)').run(id, name, 'active', new Date().toISOString());
  const op = operatorFromReq(req);
  writeAudit({ userId: op?.userId, action: 'department_create', detail: `新增部门：${name}`, paramsSnapshot: { id, name } });
  res.json({ success: true, department: { id, name, status: 'active' } });
});

/** 部门字典：停用（仅超级管理员；已有成员时拒绝） */
router.delete('/departments/:id', (req, res) => {
  if (!requireSuper(req)) { res.status(403).json({ error: '仅超级管理员可管理部门' }); return; }
  const row = db.prepare('SELECT id, name FROM departments WHERE id = ?').get(req.params.id) as { id: string; name: string } | undefined;
  if (!row) { res.status(404).json({ error: '部门不存在' }); return; }
  const used = db.prepare('SELECT COUNT(*) as c FROM users WHERE department = ?').get(row.name) as { c: number };
  if (used.c > 0) { res.status(400).json({ error: `该部门下仍有 ${used.c} 名用户，请先调整成员部门` }); return; }
  db.prepare("UPDATE departments SET status = 'disabled' WHERE id = ?").run(row.id);
  const op = operatorFromReq(req);
  writeAudit({ userId: op?.userId, action: 'department_delete', detail: `停用部门：${row.name}`, paramsSnapshot: { id: row.id, name: row.name } });
  res.json({ success: true });
});

export default router;
