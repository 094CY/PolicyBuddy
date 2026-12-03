#!/bin/bash
# PolicyBuddy 浏览器版一键启动（macOS 双击运行）
# 用法：双击启动；命令行可用 `./启动PolicyBuddy.command --restart` 强制重启、
#       `./启动PolicyBuddy.command --stop` 停止服务。
# 环境变量 PB_NO_OPEN=1 可跳过自动打开浏览器（自动化验证用）。

set -u
cd "$(dirname "$0")" || exit 1

HERE="$(pwd)"
LOG_DIR="$HOME/.policy-calibration/logs"
BACKEND_PORT=3001
FRONTEND_PORT=5173
URL="http://127.0.0.1:${FRONTEND_PORT}/"
BACKEND_LOG="$LOG_DIR/backend.log"
FRONTEND_LOG="$LOG_DIR/frontend.log"

mkdir -p "$LOG_DIR"

# 双击启动时补齐常见 Node 安装位置，不改写已配置的 Node 版本
export PATH="/usr/local/bin:/usr/bin:/bin:$PATH"
# 仅当终端里找不到 node 时才加载 nvm，且不主动切换版本：
# 编译原生模块用的 Node 必须与实际启动后端的 Node 完全一致，否则 ABI 不匹配。
if ! command -v node >/dev/null 2>&1 && [ -s "$HOME/.nvm/nvm.sh" ]; then
  # shellcheck disable=SC1090
  . "$HOME/.nvm/nvm.sh"
  nvm use default >/dev/null 2>&1 || true
fi

kill_port() {
  local port="$1"
  local pids
  pids=$(lsof -ti "tcp:${port}" 2>/dev/null || true)
  for pid in $pids; do kill "$pid" 2>/dev/null || true; done
}

if [ "${1:-}" = "--stop" ]; then
  kill_port "$BACKEND_PORT"
  kill_port "$FRONTEND_PORT"
  echo "PolicyBuddy 服务已停止。"
  exit 0
fi

# 已在运行且不是强制重启：直接打开浏览器，不重复启动
backend_ok=$(curl -s -m 2 "http://127.0.0.1:${BACKEND_PORT}/api/health" | grep -c '"status":"ok"' || true)
frontend_ok=$(curl -s -o /dev/null -m 2 -w '%{http_code}' "$URL" || true)
if [ "${1:-}" != "--restart" ] && [ "$backend_ok" = "1" ] && [ "$frontend_ok" = "200" ]; then
  echo "服务已在运行，直接打开浏览器：$URL"
  [ "${PB_NO_OPEN:-}" != "1" ] && open "$URL"
  exit 0
fi

if [ "${1:-}" = "--restart" ]; then
  echo "正在停止旧服务…"
  kill_port "$BACKEND_PORT"
  kill_port "$FRONTEND_PORT"
  sleep 1
fi

if ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; then
  echo "未找到 Node.js / npm。请先安装 Node 20+（https://nodejs.org），然后重新双击本文件。"
  read -r -p "按回车键关闭…" _ || true
  exit 1
fi
echo "Node: $(node -v) | npm: $(npm -v)"

# 首次运行或依赖缺失时安装
if [ ! -d "$HERE/node_modules" ] || [ ! -d "$HERE/frontend/node_modules" ] || [ ! -d "$HERE/backend/node_modules" ]; then
  echo "首次运行：正在安装依赖（约 1-2 分钟）…"
  npm install --silent && npm run bootstrap --silent
fi

# better-sqlite3 是原生模块，ABI 必须与「实际启动后端的那个 node」完全一致。
# 检测放在 backend 目录、用同一个 node，与后端的 require('better-sqlite3') 路径一致。
# 注意：仅 require('better-sqlite3') 不会加载 .node 二进制（它在 new Database() 时才加载），
# 那样检测会假阳性。检测逻辑在 scripts/check-native.mjs，用内存库真实实例化。
check_native() {
  node "$HERE/scripts/check-native.mjs" >/dev/null 2>&1
}
if ! check_native; then
  echo "正在编译本地数据库模块…"
  npm run rebuild:native --silent || true
fi
# 二次校验：编译失败必须明确停止，不能带着坏模块启动后端再崩一次
if ! check_native; then
  echo "数据库模块与当前 Node ($(node -v), ABI $(node -p 'process.versions.modules')) 不匹配，且自动编译未成功。"
  echo "请手动执行：cd backend && npm rebuild better-sqlite3 --build-from-source，然后重新双击本文件。"
  read -r -p "按回车键关闭…" _ || true
  exit 1
fi

# 后端用编译产物启动（比 tsx watch 稳定）；每次启动重新编译保证代码最新
echo "正在构建服务端…"
npm run build:backend --silent || {
  echo "服务端构建失败，请查看终端输出。"
  read -r -p "按回车键关闭…" _ || true
  exit 1
}

# 启动后端（若端口空闲）
if [ "$(curl -s -m 2 "http://127.0.0.1:${BACKEND_PORT}/api/health" | grep -c '"status":"ok"' || true)" != "1" ]; then
  echo "正在启动服务端 :${BACKEND_PORT} …"
  PORT="$BACKEND_PORT" BIND_HOST=127.0.0.1 nohup npm --prefix backend start > "$BACKEND_LOG" 2>&1 &
fi

# 启动前端 dev server
if [ "$(curl -s -o /dev/null -m 2 -w '%{http_code}' "$URL" || true)" != "200" ]; then
  echo "正在启动前端 :${FRONTEND_PORT} …"
  (cd frontend && nohup npx vite --host 127.0.0.1 --port "$FRONTEND_PORT" > "$FRONTEND_LOG" 2>&1 &)
fi

# 等待就绪
ready=0
for _ in $(seq 1 40); do
  b=$(curl -s -m 2 "http://127.0.0.1:${BACKEND_PORT}/api/health" | grep -c '"status":"ok"' || true)
  f=$(curl -s -o /dev/null -m 2 -w '%{http_code}' "$URL" || true)
  if [ "$b" = "1" ] && [ "$f" = "200" ]; then ready=1; break; fi
  sleep 1
done

if [ "$ready" != "1" ]; then
  echo "启动超时或未就绪，日志末尾："
  echo "--- 后端 $BACKEND_LOG ---"
  tail -12 "$BACKEND_LOG" 2>/dev/null || true
  echo "--- 前端 $FRONTEND_LOG ---"
  tail -8 "$FRONTEND_LOG" 2>/dev/null || true
  read -r -p "按回车键关闭…" _ || true
  exit 1
fi

echo ""
echo "  PolicyBuddy 已启动（浏览器模式）"
echo "  访问地址：$URL"
echo "  后端健康检查：http://127.0.0.1:${BACKEND_PORT}/api/health"
echo "  日志目录：$LOG_DIR"
echo "  停止服务：命令行执行  ./启动PolicyBuddy.command --stop"
echo ""
[ "${PB_NO_OPEN:-}" != "1" ] && open "$URL"
