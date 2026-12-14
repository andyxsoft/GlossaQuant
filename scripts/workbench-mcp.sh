#!/bin/sh
set -eu

cd "$(dirname "$0")/.."
product_name=$(/usr/bin/plutil -extract productName raw -o - src-tauri/tauri.conf.json)
app="src-tauri/target/release/bundle/macos/$product_name.app"
executable="$app/Contents/MacOS/trading-workbench"
development="src-tauri/target/debug/trading-workbench"

has_research_runtime() {
  [ -x "$1" ] && [ -x "$2/node" ] && [ -f "$2/service.mjs" ]
}

selected=""
if has_research_runtime "$executable" "$app/Contents/Resources/research"; then
  selected="$executable"
fi
if has_research_runtime "$development" "src-tauri/target/debug/research" &&
    { [ -z "$selected" ] || [ "$development" -nt "$selected" ]; }; then
  selected="$development"
fi
if [ -z "$selected" ]; then
  echo "请先构建 $product_name 浏览器工作台和研究运行时，或使用已安装工作台的 Agent 接入命令。" >&2
  exit 1
fi
exec "$selected" --research-mcp
