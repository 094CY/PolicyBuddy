#!/usr/bin/env node
const base = process.env.SMOKE_BASE_URL || 'http://127.0.0.1:3001';

async function check(path, method = 'GET', body) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { ok: res.ok, status: res.status, text: text.slice(0, 300) };
}

async function main() {
  const cases = [
    ['/api/health'],
    ['/api/policies'],
    ['/api/knowledge'],
    ['/api/workdata'],
    ['/api/skills'],
    ['/api/deadlines/stats'],
    ['/api/fund/stats'],
  ];

  let failed = 0;
  for (const [path] of cases) {
    try {
      const r = await check(path);
      if (!r.ok) failed++;
      console.log(`${r.ok ? 'OK' : 'FAIL'} ${path} -> ${r.status}`);
    } catch (e) {
      failed++;
      console.log(`FAIL ${path} -> ${e.message}`);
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
