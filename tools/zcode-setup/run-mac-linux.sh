#!/bin/sh
# run-mac-linux.sh — macOS / Linux 一键运行： ./run-mac-linux.sh [--dry-run 等参数会透传]
set -e
cd "$(dirname "$0")"
if ! command -v node >/dev/null 2>&1; then
  echo '✗ 没找到 Node.js。Our Free Model 本身就需要 Node ^22.19 或 >=24，请先安装。'
  exit 1
fi
exec node ./setup-zcode-ofm.mjs "$@"
