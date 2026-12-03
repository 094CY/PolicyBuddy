/**
 * better-sqlite3 原生模块 ABI 检测。
 *
 * 关键点：只 require('better-sqlite3') 不会加载 .node 二进制 —— 该库在
 * new Database() 时才通过 bindings 加载，所以「能 require」不代表 ABI 匹配。
 * 这里用内存库真实实例化一次；启动脚本据此决定是否需要重编译。
 * 使用与后端启动相同的 Node 进程，避免版本不一致。
 */
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.resolve(here, '../backend/package.json'));

try {
  const Database = require('better-sqlite3');
  const db = new Database(':memory:');
  db.close();
  console.log('native-ok');
  process.exit(0);
} catch (e) {
  console.error('native-failed:', e instanceof Error ? e.message : String(e));
  process.exit(1);
}
