#!/usr/bin/env bash
# Ubuntu / Linux 启动脚本
# 用法: DIRECTOR_WORKSPACE=~/Director/workspace ./start-ubuntu.sh
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
export DIRECTOR_WORKSPACE="${DIRECTOR_WORKSPACE:-$HOME/Director/workspace}"
export DIRECTOR_WEB_PORT="${DIRECTOR_WEB_PORT:-3000}"
export DIRECTOR_BIND="${DIRECTOR_BIND:-127.0.0.1}"
echo "Workspace: $DIRECTOR_WORKSPACE"
echo "Web GUI:   http://${DIRECTOR_BIND}:${DIRECTOR_WEB_PORT}"
if [ -f "$SCRIPT_DIR/server/node_modules/fastify/package.json" ]; then
  exec node "$SCRIPT_DIR/server/src/index.js"
else
  exec python3 "$SCRIPT_DIR/server.py" --bind "$DIRECTOR_BIND"
fi
