/**
 * 用户管理路由（仅 super 可管理）
 * 提供用户列表 / 新增 / 启用禁用 / 重置密码 / 删除
 * 注意：所有接口永不返回 password 字段
 */
import { Router, type Request as ExpressRequest } from 'express';
import { randomUUID } from 'crypto';
import db, { hashPassword } from '../db';
import { writeAudit } from '../utils/audit';
import { resolveUser } from '../utils/session';

const router = Router();

type UserRole = 'super' | 'admin' | 'operator' | 'viewer';
const VALID_ROLES = new Set(['super', 'admin', 'operator', 'viewer']);

function validateStrongPassword(password: string): string | null {
  if (password.length < 10) return '密码长度至少10位';
  if (!/[A-Z]/.test(password)) return '密码必须包含大写字母';
  if (!/[a-z]/.test(password)) return '密码必须包含小写字母';
  if (!/\d/.test(password)) return '密码必须包含数字';
  if (!/[^A-Za-z0-9]/.test(password)) return '密码必须包含特殊字符';
  return null;
}

interface UserRow {
  id: string;
  name: string;
  role: string;
  department: string;
  lastLogin: string;
  status: string;
  mustChangePassword: number;
}

function toPublicUser(u: UserRow) {
  return {
    id: u.id,
    name: u.name,
    role: u.role as UserRole,
    department: u.department || '',
    lastLogin: u.lastLogin || '-',
    status: (u.status === 'active' ? 'active' : 'disabled') as 'active' | 'disabled',
    mustChangePassword: Boolean(u.mustChangePassword),
  };
}

/** 解析操作者身份：只信任 Authorization 头，禁止从 body 伪造 operatorId */
function getOperatorId(req: ExpressRequest): string | null {
  const auth = req.headers.authorization;
  const token = auth && auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  return token ? resolveUser(token)?.id || null : null;
}

/** 校验操作者是 super 用户；返回 user row 或 null */
function requireSuper(req: ExpressRequest): UserRow | null {
  const opId = getOperatorId(req);
  if (!opId) return null;
  const op = db.prepare('SELECT * FROM users WHERE id = ? AND status = ?').get(opId, 'active') as UserRow | undefined;
  if (!op || op.role !== 'super') return null;
  return op;
}

// ── 修改用户角色 / 部门 / 状态（仅超级管理员） ──
router.put('/:id', (req, res) => {
  const op = requireSuper(req);
  if (!op) { res.status(403).json({ error: '仅超级管理员可修改用户角色与部门' }); return; }
  const id = req.params.id;
  const target = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as UserRow | undefined;
  if (!target) { res.status(404).json({ error: '用户不存在' }); return; }
  const { role, department, status } = req.body as { role?: string; department?: string; status?: string };
  if (role !== undefined && !VALID_ROLES.has(role)) { res.status(400).json({ error: '角色不合法' }); return; }
  if (status !== undefined && !['active', 'disabled'].includes(status)) { res.status(400).json({ error: '状态不合法' }); return; }
  if (status === 'disabled' && id === op.id) { res.status(400).json({ error: '不能禁用当前登录账号' }); return; }
  if (role && role !== 'super' && target.role === 'super') {
    const supers = db.prepare("SELECT COUNT(*) as c FROM users WHERE role = 'super' AND status = 'active'").get() as { c: number };
    if (supers.c <= 1) { res.status(400).json({ error: '必须保留至少一名启用中的超级管理员' }); return; }
  }
  if (department !== undefined) {
    const dept = db.prepare("SELECT name FROM departments WHERE name = ? AND status = 'active'").get(department) as { name: string } | undefined;
    if (!dept) { res.status(400).json({ error: '部门必须来自部门字典' }); return; }
  }
  const nextRole = role ?? target.role;
  const nextDept = department ?? target.department;
  const nextStatus = status ?? target.status;
  db.prepare('UPDATE users SET role = ?, department = ?, status = ? WHERE id = ?').run(nextRole, nextDept, nextStatus, id);
  writeAudit({
    userId: op.id, userName: op.name, action: 'user_role_update',
    detail: `调整用户「${target.name}」：角色 ${target.role}→${nextRole}，部门 ${target.department}→${nextDept}`,
    paramsSnapshot: { id, from: { role: target.role, department: target.department, status: target.status }, to: { role: nextRole, department: nextDept, status: nextStatus } },
  });
  res.json({ success: true, user: toPublicUser({ ...target, role: nextRole, department: nextDept, status: nextStatus } as UserRow) });
});

// ── 用户列表（admin 及以上可查看，用于审批人选择等场景） ──
router.get('/', (req, res) => {
  const opId = getOperatorId(req);
  if (!opId) {
    res.status(401).json({ error: '未授权' });
    return;
  }
  const op = db.prepare('SELECT role FROM users WHERE id = ? AND status = ?',).get(opId, 'active') as { role: string } | undefined;
  if (!op || !['super', 'admin'].includes(op.role)) {
    res.status(403).json({ error: '无权查看用户列表' });
    return;
  }
  const rows = db.prepare('SELECT * FROM users ORDER BY rowid ASC').all() as UserRow[];
  res.json(rows.map(toPublicUser));
});

// ── 新增用户（仅 super） ──
router.post('/', (req, res) => {
  const op = requireSuper(req);
  if (!op) {
    res.status(403).json({ error: '仅超级管理员可管理用户' });
    return;
  }
  const { name, password, role, department } = req.body as { name?: string; password?: string; role?: string; department?: string };
  if (!name?.trim() || !password) {
    res.status(400).json({ error: '用户名和密码不能为空' });
    return;
  }
  if (!VALID_ROLES.has(role || '')) {
    res.status(400).json({ error: '无效的角色' });
    return;
  }
  const strengthErr = validateStrongPassword(password);
  if (strengthErr) {
    res.status(400).json({ error: strengthErr });
    return;
  }
  const exists = db.prepare('SELECT id FROM users WHERE name = ?').get(name.trim());
  if (exists) {
    res.status(409).json({ error: `用户名「${name.trim()}」已存在` });
    return;
  }
  const id = `user_${randomUUID()}`;
  db.prepare('INSERT INTO users (id, name, password, role, department, status, mustChangePassword) VALUES (?, ?, ?, ?, ?, ?, 0)')
    .run(id, name.trim(), hashPassword(password), role, (department || '').trim() || '未分配', 'active');
  writeAudit({ userId: op.id, userName: op.name, action: 'user_create', detail: `新增用户 ${name.trim()}（角色 ${role || 'viewer'}）` });
  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as UserRow;
  res.json({ success: true, user: toPublicUser(row) });
});

// ── 启用/禁用（仅 super） ──
router.put('/:id/status', (req, res) => {
  const op = requireSuper(req);
  if (!op) {
    res.status(403).json({ error: '仅超级管理员可管理用户' });
    return;
  }
  const { status } = req.body as { status?: string };
  if (status !== 'active' && status !== 'disabled') {
    res.status(400).json({ error: '无效的状态' });
    return;
  }
  const target = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id) as UserRow | undefined;
  if (!target) {
    res.status(404).json({ error: '用户不存在' });
    return;
  }
  if (target.id === op.id && status === 'disabled') {
    res.status(400).json({ error: '不能禁用自己的账号' });
    return;
  }
  const activeSuperCount = (db.prepare("SELECT COUNT(*) as c FROM users WHERE role = 'super' AND status = 'active' AND id != ?").get(req.params.id) as { c: number }).c;
  if (target.role === 'super' && status === 'disabled' && activeSuperCount === 0) {
    res.status(400).json({ error: '系统至少需要保留一名可用的超级管理员' });
    return;
  }
  db.prepare('UPDATE users SET status = ? WHERE id = ?').run(status, req.params.id);
  writeAudit({ userId: op.id, userName: op.name, action: 'user_status', detail: `将用户 ${target.name} 状态改为 ${status}` });
  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id) as UserRow;
  res.json({ success: true, user: toPublicUser(row) });
});

// ── 重置密码（仅 super；重置后目标用户下次登录强制改密） ──
router.put('/:id/password', (req, res) => {
  const op = requireSuper(req);
  if (!op) {
    res.status(403).json({ error: '仅超级管理员可管理用户' });
    return;
  }
  const { password } = req.body as { password?: string };
  if (!password) {
    res.status(400).json({ error: '新密码不能为空' });
    return;
  }
  const strengthErr = validateStrongPassword(password);
  if (strengthErr) {
    res.status(400).json({ error: strengthErr });
    return;
  }
  const target = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id) as UserRow | undefined;
  if (!target) {
    res.status(404).json({ error: '用户不存在' });
    return;
  }
  db.prepare('UPDATE users SET password = ?, mustChangePassword = 1 WHERE id = ?').run(hashPassword(password), req.params.id);
  writeAudit({ userId: op.id, userName: op.name, action: 'user_reset_password', detail: `重置用户 ${target.name} 的密码` });
  res.json({ success: true });
});

// ── 删除用户（仅 super） ──
router.delete('/:id', (req, res) => {
  const op = requireSuper(req);
  if (!op) {
    res.status(403).json({ error: '仅超级管理员可管理用户' });
    return;
  }
  if (req.params.id === op.id) {
    res.status(400).json({ error: '不能删除自己的账号' });
    return;
  }
  const target = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id) as UserRow | undefined;
  if (!target) {
    res.status(404).json({ error: '用户不存在' });
    return;
  }
  if (target.role === 'super') {
    const activeSuperCount = (db.prepare("SELECT COUNT(*) as c FROM users WHERE role = 'super' AND status = 'active'").get() as { c: number }).c;
    if (activeSuperCount <= 1) {
      res.status(400).json({ error: '系统至少需要保留一名超级管理员' });
      return;
    }
  }
  db.prepare('DELETE FROM users WHERE id = ?').run(req.params.id);
  writeAudit({ userId: op.id, userName: op.name, action: 'user_delete', detail: `删除用户 ${target.name}` });
  res.json({ success: true });
});

export default router;
