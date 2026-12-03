// origin: 094CY/PolicyBuddy
import express from 'express';
import cors from 'cors';
import path from 'path';
import { randomUUID } from 'crypto';
import { UPLOADS_DIR } from './utils/paths';

import uploadRoutes from './routes/upload';
import analyzeRoutes from './routes/analyze';
import policyRoutes from './routes/policies';
import knowledgeRoutes from './routes/knowledge';
import workDataRoutes from './routes/workdata';
import materialsRoutes from './routes/materials';
import authRoutes from './routes/auth';
import usersRoutes from './routes/users';
import chatRoutes from './routes/chat';
import skillsRoutes from './routes/skills';
import deadlinesRoutes from './routes/deadlines';
import fundRoutes from './routes/fund';
import auditLogsRoutes from './routes/auditLogs';
import modelsRoutes from './routes/models';
import permissionsRoutes from './routes/permissions';
import db from './db';
import { resolveUser } from './utils/session';

const app = express();
const PORT = Number(process.env.PORT) || 3001;
const BODY_LIMIT = process.env.BODY_LIMIT || '4mb';
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
// 默认只监听本机，避免浏览器应用把数据接口暴露到局域网；
// 内网 Web 部署时显式设置 BIND_HOST=0.0.0.0 并配置 ALLOWED_ORIGINS 白名单。
const BIND_HOST = process.env.BIND_HOST || '127.0.0.1';

app.disable('x-powered-by');

app.use((req, res, next) => {
  const requestId = randomUUID();
  res.setHeader('x-request-id', requestId);
  (req as express.Request & { requestId?: string }).requestId = requestId;
  next();
});

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');
  next();
});

app.use(cors({
  origin: (origin, cb) => {
    // 无 Origin 的请求（Electron file://、本机 curl、后端自检）放行
    if (!origin) return cb(null, true);
    if (ALLOWED_ORIGINS.includes(origin)) return cb(null, true);
    // 未配置白名单时只放行本机开发来源，不再对任意网页开放写接口
    let isLocal = false;
    try {
      const u = new URL(origin);
      isLocal = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
    } catch { isLocal = false; }
    if (ALLOWED_ORIGINS.length === 0 && isLocal) return cb(null, true);
    cb(new Error('CORS origin denied'));
  },
}));
app.use(express.json({ limit: BODY_LIMIT }));

// ── 会话鉴权 + 权限矩阵中间件 ──────────────────────────────────────
// 身份取自 Authorization: Bearer <签名令牌>，服务端校验签名、有效期、用户状态与令牌代次；
// 写操作按 role_permissions 表判定，超级管理员始终放行，避免自我锁死。
// AUTH_STRICT=0 只用于本机开发调试，生产默认严格鉴权。
const AUTH_STRICT = process.env.AUTH_STRICT !== '0';
const AUTH_WHITELIST_PREFIXES = ['/api/health', '/api/ready', '/api/smoke', '/api/auth/login', '/api/auth/change-password'];
const MODULE_BY_PREFIX: Array<[string, string]> = [
  ['/api/permissions', 'permissions'], ['/api/users', 'users'], ['/api/audit-logs', 'audit'],
  ['/api/deadlines', 'settings'], ['/api/skills', 'skills'],
  ['/api/knowledge', 'knowledge'], ['/api/policies', 'knowledge'], ['/api/workdata', 'knowledge'],
  ['/api/models', 'settings'],
  ['/api/analyze', 'tasks'], ['/api/tasks', 'tasks'], ['/api/materials', 'tasks'],
  ['/api/chat', 'tasks'], ['/api/fund', 'tasks'], ['/api/upload', 'tasks'],
];
const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
/** /api/permissions 自身只有超级管理员能写 */
const SUPER_ONLY_PREFIXES = ['/api/permissions', '/api/users'];

app.use((req, res, next) => {
  if (req.method === 'OPTIONS') { next(); return; }
  if (AUTH_WHITELIST_PREFIXES.some((p) => req.path.startsWith(p))) { next(); return; }
  const auth = req.headers.authorization;
  const token = typeof auth === 'string' && auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  const resolved = token ? resolveUser(token) : null;
  const user = resolved ? { id: resolved.id, role: resolved.role, status: resolved.status } : undefined;
  (req as express.Request & { authUser?: { id: string; role: string; department?: string } }).authUser = resolved
    ? { id: resolved.id, role: resolved.role, department: resolved.department } : undefined;

  if (!user && !hasAuthHeader(req) && !AUTH_STRICT && !WRITE_METHODS.has(req.method)) {
    // 仅本机开发模式允许无身份的读取
    next(); return;
  }
  if (!user) {
    res.status(401).json({ error: '未授权访问，请先登录', code: 'UNAUTHORIZED' }); return;
  }
  if (user.role === 'super') { next(); return; }

  const module = MODULE_BY_PREFIX.find(([prefix]) => req.path.startsWith(prefix))?.[1] || 'tasks';
  const permModule = module === 'permissions' ? 'users' : module;
  const row = db.prepare('SELECT level FROM role_permissions WHERE role = ? AND module = ?').get(user.role, permModule) as { level: string } | undefined;
  const level = row?.level || 'none';
  if (WRITE_METHODS.has(req.method) && (level === 'none' || level === 'read')) {
    res.status(403).json({ error: `当前角色无「${permModule}」编辑权限，请联系管理员`, code: 'FORBIDDEN' }); return;
  }
  if (WRITE_METHODS.has(req.method) && SUPER_ONLY_PREFIXES.some((p) => req.path.startsWith(p)) && level !== 'admin') {
    res.status(403).json({ error: '仅超级管理员可执行该操作', code: 'FORBIDDEN' }); return;
  }
  if (!WRITE_METHODS.has(req.method) && level === 'none' && ['/api/audit-logs', '/api/users'].some((p) => req.path.startsWith(p))) {
    res.status(403).json({ error: '当前角色无权查看该数据', code: 'FORBIDDEN' }); return;
  }
  next();
});

function hasAuthHeader(req: express.Request): boolean {
  return typeof req.headers.authorization === 'string' && req.headers.authorization.startsWith('Bearer ');
}

/** 上传文件仅对已登录用户可读；全局中间件已校验令牌，这里再独立判定一次。 */
function assertUploadReadable(req: express.Request, res: express.Response, next: express.NextFunction): void {
  const authUser = (req as express.Request & { authUser?: { id: string } }).authUser;
  if (!authUser?.id) {
    res.status(401).json({ error: '下载文件需要登录', code: 'UNAUTHORIZED' });
    return;
  }
  next();
}

// 上传文件静态访问：禁止目录列举、隐藏文件、路径穿越；
// 默认仅监听 127.0.0.1，配合 CORS 白名单避免局域网/任意网页直接下载政务原文。
const uploadStaticOptions = {
  dotfiles: 'deny' as const,
  index: false,
  redirect: false,
  fallthrough: false,
  setHeaders(res: express.Response) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
  },
};
app.use('/uploads', assertUploadReadable, express.static(UPLOADS_DIR, uploadStaticOptions));
app.use('/api/uploads', assertUploadReadable, express.static(UPLOADS_DIR, uploadStaticOptions));

app.use('/api/upload', uploadRoutes);
app.use('/api/analyze', analyzeRoutes);
app.use('/api/tasks', analyzeRoutes);
app.use('/api/policies', policyRoutes);
app.use('/api/knowledge', knowledgeRoutes);
app.use('/api/workdata', workDataRoutes);
app.use('/api/materials', materialsRoutes);
app.use('/api/auth', authRoutes);
app.use('/api/users', usersRoutes);
app.use('/api/chat', chatRoutes);
app.use('/api/skills', skillsRoutes);
app.use('/api/deadlines', deadlinesRoutes);
app.use('/api/fund', fundRoutes);
app.use('/api/audit-logs', auditLogsRoutes);
app.use('/api/models', modelsRoutes);
app.use('/api/permissions', permissionsRoutes);

app.get('/api/health', (_req, res) => {
  // 验证 DB 连通性
  try {
    const db = require('./db').default;
    db.prepare('SELECT 1').get();
    res.json({ status: 'ok', db: 'connected', timestamp: new Date().toISOString() });
  } catch {
    res.status(503).json({ status: 'error', db: 'disconnected' });
  }
});

app.get('/api/ready', (_req, res) => {
  res.json({ status: 'ready', service: 'policy-calibration-backend', timestamp: new Date().toISOString() });
});

// ── Smoke 自检接口（C-3）──
app.get('/api/smoke', (_req, res) => {
  const checks: Record<string, { ok: boolean; detail?: string }> = {};

  // 1. DB 连接检测
  try {
    const { default: db } = require('./db');
    const row = db.prepare('SELECT COUNT(*) as c FROM users').get() as { c: number };
    checks.db = { ok: true, detail: `users=${row.c}` };
  } catch (e) {
    checks.db = { ok: false, detail: String(e) };
  }

  // 2. uploads 目录
  try {
    const fs = require('fs');
    checks.uploads = { ok: fs.existsSync(UPLOADS_DIR), detail: fs.existsSync(UPLOADS_DIR) ? 'ok' : 'missing' };
  } catch {
    checks.uploads = { ok: false };
  }

  // 3. 环境变量
  checks.env = {
    ok: true,
    detail: `NODE_ENV=${process.env.NODE_ENV || 'dev'} AUTH_STRICT=${AUTH_STRICT ? '1' : '0'}`,
  };

  const allOk = Object.values(checks).every((c) => c.ok);
  res.status(allOk ? 200 : 500).json({
    status: allOk ? 'ok' : 'degraded',
    checks,
    uptime: Math.floor(process.uptime()),
    timestamp: new Date().toISOString(),
  });
});

app.use((req, res) => {
  res.status(404).json({ error: `Not Found: ${req.method} ${req.path}` });
});

app.use((err: unknown, req: express.Request, res: express.Response, _next: express.NextFunction) => {
  const message = err instanceof Error ? err.message : String(err);
  const requestId = (req as express.Request & { requestId?: string }).requestId;
  console.error('[API ERROR]', { requestId, method: req.method, path: req.path, message });
  if (message.includes('CORS')) {
    res.status(403).json({ error: 'CORS_DENIED', requestId });
    return;
  }
  // 生产响应不回传内部错误文本、路径或环境变量，详细信息仅写服务端日志
  res.status(500).json({ error: 'INTERNAL_SERVER_ERROR', requestId });
});

app.listen(PORT, BIND_HOST, () => {
  console.log(`PolicyBuddy API server running on ${BIND_HOST}:${PORT}`);
  scheduleAutoBackup();
});

// ── 自动定时备份（C-4）──────────────────────────────────────────
// 静默按自然日备份一次，最多保留最近 7 天的快照
function scheduleAutoBackup() {
  const BACKUP_INTERVAL_MS = parseInt(process.env.BACKUP_INTERVAL_MS || '', 10) || 24 * 60 * 60 * 1000; // 24h
  const BACKUP_MAX = parseInt(process.env.BACKUP_MAX || '7', 10);

  const doBackup = () => {
    try {
      const fs = require('fs');
      const pathLib = require('path');
      const { DATA_DIR } = require('./utils/paths') as { DATA_DIR: string };
      const dbFile = pathLib.join(DATA_DIR, 'data.db');
      if (!fs.existsSync(dbFile)) { console.warn('[AutoBackup] 数据库文件不存在，跳过', dbFile); return; }
      const backupDir = pathLib.join(DATA_DIR, 'backups');
      if (!fs.existsSync(backupDir)) fs.mkdirSync(backupDir, { recursive: true });
      const listFiles = () => (fs.readdirSync(backupDir) as string[])
        .filter((f) => /^auto-backup-\d{4}-\d{2}-\d{2}T.*\.db$/.test(f))
        .sort();
      // 数据库本身就是权威数据源，备份静默按天一次即可：同一天重启不重复生成
      const today = new Date().toISOString().slice(0, 10);
      const existing = listFiles();
      if (existing.some((f) => f.startsWith(`auto-backup-${today}T`))) {
        console.log('[AutoBackup] 今日已备份，跳过'); return;
      }
      const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const dest = pathLib.join(backupDir, `auto-backup-${ts}.db`);
      fs.copyFileSync(dbFile, dest);
      // 每个自然日只保留最新一份，再按天数保留最近 BACKUP_MAX 份
      const byDay = new Map<string, string>();
      for (const f of listFiles()) byDay.set(f.slice('auto-backup-'.length, 'auto-backup-'.length + 10), f);
      const keep = Array.from(byDay.values()).slice(-BACKUP_MAX);
      for (const f of listFiles()) {
        if (!keep.includes(f)) {
          try { fs.unlinkSync(pathLib.join(backupDir, f)); } catch { /* ignore */ }
        }
      }
      console.log(`[AutoBackup] Saved to ${dest}`);
    } catch (e) {
      console.error('[AutoBackup] Failed:', e);
    }
  };

  // 启动时等待10s再执行一次，之后按间隔执行
  setTimeout(() => {
    doBackup();
    setInterval(doBackup, BACKUP_INTERVAL_MS);
  }, 10_000);
}
