#!/bin/sh
set -eu

cd "$(dirname "$0")/.."
product_name=$(/usr/bin/plutil -extract productName raw -o - src-tauri/tauri.conf.json)
app="src-tauri/target/release/bundle/macos/$product_name.app"
executable="$app/Contents/MacOS/trading-workbench"
if [ ! -x "$executable" ] || [ ! -f "$app/Contents/Resources/research/service.mjs" ]; then
  echo "请先执行 npm run desktop:build，生成带研究服务的 $product_name App。" >&2
  exit 1
fi
exec "$executable" --research-mcp
