#!/usr/bin/env bash
# 构建 Android / Web 端使用的 Go core（WASM）。
#
# 输出：
#   www/core/core.wasm     —— Go 决策核心（selectSession / answer / summary）
#   www/core/wasm_exec.js  —— Go 运行时的 JS 胶水层，必须与 Go 版本一致
#
# 需要 Go 1.27+。若 go 不在 PATH，用 GO_BIN 指定：
#   GO_BIN=/home/you/opt/go/bin/go ./scripts/build-wasm.sh
set -euo pipefail
cd "$(dirname "$0")/.."

GO_BIN="${GO_BIN:-go}"
if ! command -v "$GO_BIN" >/dev/null 2>&1; then
  echo "找不到 go：$GO_BIN（可用 GO_BIN 指定路径）" >&2
  exit 1
fi

# core/ 是独立 module，WASM 入口在 core/wasm
(
  cd core
  GOOS=js GOARCH=wasm "$GO_BIN" build -trimpath -ldflags='-s -w' -o ../www/core/core.wasm ./wasm
  cp "$("$GO_BIN" env GOROOT)/lib/wasm/wasm_exec.js" ../www/core/wasm_exec.js
)

ls -lh www/core/core.wasm www/core/wasm_exec.js
