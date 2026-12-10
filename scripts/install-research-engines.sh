#!/bin/sh
set -eu
umask 077

target="${1:-all}"
case "$target" in
  all|openpinescript|ml4t) ;;
  *) printf '%s\n' '使用方法：sh scripts/install-research-engines.sh [all|openpinescript|ml4t]' >&2; exit 2 ;;
esac

data="${WORKBENCH_DATA_DIR:-$HOME/Library/Application Support/local.trading.workbench}"
case "$data" in /*) ;; *) printf '%s\n' 'WORKBENCH_DATA_DIR 需要绝对路径。' >&2; exit 2 ;; esac
engines="$data/research/engines"
mkdir -p "$engines"

if [ "$target" = "all" ] || [ "$target" = "openpinescript" ]; then
  command -v npm >/dev/null || { printf '%s\n' '安装 OpenPineScript 需要 Node.js/npm。' >&2; exit 1; }
  mkdir -p "$engines/openpinescript"
  npm install --prefix "$engines/openpinescript" --registry https://registry.npmjs.org/ \
    --ignore-scripts --no-audit --no-fund --save-exact openpinescript@0.2.2
fi

if [ "$target" = "all" ] || [ "$target" = "ml4t" ]; then
  uv_tool="${WORKBENCH_UV:-uv}"
  command -v "$uv_tool" >/dev/null || { printf '%s\n' '安装 ML4T Backtest 需要 uv。' >&2; exit 1; }
  if [ ! -x "$engines/ml4t/bin/python" ]; then
    "$uv_tool" venv --python 3.12 "$engines/ml4t"
  fi
  "$uv_tool" pip install --only-binary :all: --python "$engines/ml4t/bin/python" \
    --index-url https://pypi.org/simple 'ml4t-backtest==0.2.2'
fi
