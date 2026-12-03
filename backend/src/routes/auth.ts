import { Router } from 'express';
import db, { hashPassword, verifyPassword } from '../db';
import { writeAudit } from '../utils/audit';
import { signToken, issueToken, verifyToken } from '../utils/session';

type UserRole = 'super' | 'admin' | 'operator' | 'viewer';

const router = Router();

function validateStrongPassword(password: string): string | null {
  if (password.length < 10) return '密码长度至少10位';
  if (!/[A-Z]/.test(password)) return '密码必须包含大写字母';
  if (!/[a-z]/.test(password)) return '密码必须包含小写字母';
  if (!/\d/.test(password)) return '密码必须包含数字';
  if (!/[^A-Za-z0-9]/.test(password)) return '密码必须包含特殊字符';
  return null;
}

router.post('/login', (req, res) => {
  const { name, password } = req.body;
  if (!name || !password) {
    res.status(400).json({ error: '用户名和密码不能为空' });
    return;
  }

  const user = db.prepare('SELECT * FROM users WHERE name = ? AND status = ?')
    .get(name, 'active') as
    | { id: string; name: string; password: string; role: string; department: string; lastLogin: string; mustChangePassword?: number }
    | undefined;

  if (!user || !verifyPassword(password, user.password)) {
    res.status(401).json({ error: '用户名或密码错误，或账号已被禁用' });
    return;
  }

  // 历史口令在校验通过后立即升级为每用户随机盐 scrypt。
  if (!user.password.startsWith('scrypt$')) {
    db.prepare('UPDATE users SET password = ? WHERE id = ?').run(hashPassword(password), user.id);
  }

  const now = new Date().toISOString().slice(0, 16).replace('T', ' ');
  db.prepare('UPDATE users SET lastLogin = ? WHERE id = ?').run(now, user.id);
  const epochRow = db.prepare('SELECT token_epoch FROM users WHERE id = ?').get(user.id) as { token_epoch: number } | undefined;
  const token = signToken(user.id, Number(epochRow?.token_epoch || 0));

  res.json({
    id: user.id,
    token,
    name: user.name,
    role: user.role as UserRole,
    department: user.department || '',
    lastLogin: now,
    status: 'active' as const,
    mustChangePassword: Boolean(user.mustChangePassword),
  });
});

router.post('/logout', (req, res) => {
  const auth = req.headers.authorization;
  const token = typeof auth === 'string' && auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  const payload = token ? verifyToken(token) : null;
  if (payload) {
    db.prepare('UPDATE users SET token_epoch = token_epoch + 1 WHERE id = ?').run(payload.uid);
  }
  res.json({ success: true });
});

router.post('/change-password', (req, res) => {
  const { userId, oldPassword, newPassword } = req.body as { userId: string; oldPassword: string; newPassword: string };
  if (!userId || !oldPassword || !newPassword) {
    res.status(400).json({ error: '缺少必要字段' });
    return;
  }

  const strengthErr = validateStrongPassword(newPassword);
  if (strengthErr) {
    res.status(400).json({ error: strengthErr });
    return;
  }

  const row = db.prepare('SELECT id, password, name FROM users WHERE id = ? AND status = ?').get(userId, 'active') as
    | { id: string; password: string; name: string }
    | undefined;
  if (!row) {
    res.status(404).json({ error: '用户不存在或已禁用' });
    return;
  }

  if (!verifyPassword(oldPassword, row.password)) {
    res.status(401).json({ error: '原密码错误' });
    return;
  }
  if (verifyPassword(newPassword, row.password)) {
    res.status(400).json({ error: '新密码不能与原密码相同' });
    return;
  }

  db.prepare('UPDATE users SET password = ?, mustChangePassword = 0, token_epoch = token_epoch + 1 WHERE id = ?')
    .run(hashPassword(newPassword), userId);
  writeAudit({ userId, userName: row.name, action: 'change_password', detail: `修改密码：${row.name}` });

  res.json({ success: true, token: issueToken(userId) });
});

router.get('/me', (req, res) => {
  // 身份只从 Authorization 头解析，移除 query 回退（避免任意枚举他人身份）
  const authHeader = req.headers.authorization;
  const token = authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const payload = token ? verifyToken(token) : null;
  if (!payload) {
    res.status(401).json({ error: '未登录' });
    return;
  }
  const user = db.prepare('SELECT id, name, role, department, lastLogin, status, token_epoch, mustChangePassword FROM users WHERE id = ? AND status = ?')
    .get(payload.uid, 'active') as
    | { id: string; name: string; role: string; department: string; lastLogin: string; status: string; token_epoch: number; mustChangePassword?: number }
    | undefined;
  if (!user || Number(user.token_epoch || 0) !== Number(payload.ep || 0)) {
    res.status(401).json({ error: '登录状态已失效，请重新登录' });
    return;
  }
  res.json({
    id: user.id,
    name: user.name,
    role: user.role as UserRole,
    department: user.department || '',
    lastLogin: user.lastLogin,
    status: user.status as 'active' | 'disabled',
    mustChangePassword: Boolean(user.mustChangePassword),
  });
});

export default router;
