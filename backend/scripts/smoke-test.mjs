#!/usr/bin/env node
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';

const base = process.env.SMOKE_BASE_URL || 'http://127.0.0.1:3001';

/** 本机冒烟：优先用环境变量令牌；否则用本机密钥与数据库派生一次有效令牌，不保存任何口令。 */
function localToken() {
  if (process.env.SMOKE_TOKEN) return process.env.SMOKE_TOKEN;
  const dir = path.join(os.homedir(), '.policy-calibration');
  const secret = Buffer.from(fs.readFileSync(path.join(dir, 'auth-secret'), 'utf8').trim(), 'hex');
  const db = new Database(path.join(dir, 'data.db'), { readonly: true });
  const row = db.prepare("SELECT id, token_epoch FROM users WHERE role = 'super' AND status = 'active' LIMIT 1").get();
  db.close();
  if (!row) throw new Error('本机数据库没有启用中的超级管理员，无法生成冒烟令牌');
  const body = Buffer.from(JSON.stringify({
    uid: row.id, exp: Date.now() + 60_000, ep: Number(row.token_epoch || 0),
  })).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${sig}`;
}

async function check(pathname, token) {
  const res = await fetch(`${base}${pathname}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
  });
  const text = await res.text();
  return { ok: res.ok, status: res.status, text: text.slice(0, 300) };
}

async function main() {
  // 健康 / 就绪 / 冒烟接口在鉴权白名单内，其余接口必须携带有效令牌
  const cases = [
    ['/api/health', false],
    ['/api/ready', false],
    ['/api/smoke', false],
    ['/api/policies', true],
    ['/api/knowledge', true],
    ['/api/workdata', true],
    ['/api/skills', true],
    ['/api/deadlines/stats', true],
    ['/api/fund/stats', true],
    ['/api/tasks', true],
    ['/api/permissions', true],
  ];

  let token = '';
  let failed = 0;
  for (const [pathname, auth] of cases) {
    try {
      if (auth && !token) token = localToken();
      const r = await check(pathname, auth ? token : '');
      if (!r.ok) failed++;
      console.log(`${r.ok ? 'OK' : 'FAIL'} ${pathname} -> ${r.status}`);
    } catch (e) {
      failed++;
      console.log(`FAIL ${pathname} -> ${e.message}`);
    }
  }

  if (failed > 0) {
    console.error(`Smoke test failed: ${failed}`);
    process.exit(1);
  }
  console.log('Smoke test passed');
}

main().catch((e) => {
  console.error('Smoke test crashed:', e);
  process.exit(1);
});
