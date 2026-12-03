/**
 * 本机会话：HMAC 签名令牌（含有效期与用户令牌代次），不依赖第三方库。
 * 密钥持久化在数据目录，权限 0600；重启后令牌仍有效，登出/改密通过代次吊销。
 */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import db from '../db';
import { DATA_DIR } from './paths';

const secretFile = path.join(DATA_DIR, 'auth-secret');

function loadSecret(): Buffer {
  try {
    const hex = fs.readFileSync(secretFile, 'utf8').trim();
    if (/^[0-9a-f]{64}$/.test(hex)) return Buffer.from(hex, 'hex');
  } catch { /* 首次启动生成 */ }
  const secret = crypto.randomBytes(32);
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(secretFile, secret.toString('hex'), { mode: 0o600 });
  return secret;
}

const SECRET = loadSecret();
const TOKEN_TTL_MS = Number(process.env.AUTH_TOKEN_TTL_MS) || 24 * 60 * 60 * 1000;

interface TokenPayload { uid: string; exp: number; ep: number }

export function signToken(uid: string, epoch: number): string {
  const payload: TokenPayload = { uid, exp: Date.now() + TOKEN_TTL_MS, ep: epoch };
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', SECRET).update(body).digest('base64url');
  return `${body}.${sig}`;
}

export function verifyToken(token: string): TokenPayload | null {
  const [body, sig, extra] = token.split('.');
  if (!body || !sig || extra) return null;
  const expected = crypto.createHmac('sha256', SECRET).update(body).digest();
  let actual: Buffer;
  try { actual = Buffer.from(sig, 'base64url'); } catch { return null; }
  if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as TokenPayload;
    if (!p.uid || !Number.isFinite(p.exp) || p.exp < Date.now()) return null;
    return p;
  } catch { return null; }
}

/** 从令牌解析出仍有效、未被吊销的用户；任何异常都视为未登录。 */
export function resolveUser(token: string): { id: string; role: string; department: string; status: string; token_epoch: number } | null {
  const payload = verifyToken(token);
  if (!payload) return null;
  const row = db.prepare('SELECT id, role, department, status, token_epoch FROM users WHERE id = ? AND status = ?')
    .get(payload.uid, 'active') as { id: string; role: string; department: string; status: string; token_epoch: number } | undefined;
  if (!row || Number(row.token_epoch || 0) !== Number(payload.ep || 0)) return null;
  return row;
}

/** 读取用户当前令牌代次并签发新令牌 */
export function issueToken(userId: string): string {
  const row = db.prepare('SELECT token_epoch FROM users WHERE id = ?').get(userId) as { token_epoch: number } | undefined;
  return signToken(userId, Number(row?.token_epoch || 0));
}
