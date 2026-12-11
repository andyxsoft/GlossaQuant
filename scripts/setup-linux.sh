#!/bin/sh
set -eu

case "${1:-}" in
  ''|--check) [ "$#" -le 1 ] || exit 2 ;;
  -h|--help) printf '%s\n' '用法：sh scripts/setup-linux.sh [--check]'; exit 0 ;;
  *) printf '%s\n' '用法：sh scripts/setup-linux.sh [--check]' >&2; exit 2 ;;
esac

cd "$(dirname "$0")/.."
if [ "$(uname -s)" != Linux ] || [ ! -r /etc/os-release ]; then
  printf '%s\n' '此入口需要 Ubuntu 24.04。' >&2
  exit 1
fi
. /etc/os-release
if [ "${ID:-}" != ubuntu ] || [ "${VERSION_ID:-}" != 24.04 ]; then
  printf '%s\n' '此入口需要 Ubuntu 24.04。' >&2
  exit 1
fi

arch=$(uname -m)
case "$arch" in
  aarch64|x86_64) printf '通过 Ubuntu %s (%s)\n' "$VERSION_ID" "$arch" ;;
  *) printf '%s\n' '不支持的 Linux 架构。' >&2; exit 1 ;;
esac
test -f package-lock.json && test -f src-tauri/Cargo.lock || { printf '%s\n' '源码或锁文件不完整。' >&2; exit 1; }

dependencies='apparmor bubblewrap build-essential ca-certificates curl file libayatana-appindicator3-dev libgtk-3-dev librsvg2-dev libssl-dev libwebkit2gtk-4.1-dev libxdo-dev pkg-config python3.12 python3.12-venv util-linux xdg-utils'
missing=
for package in $dependencies; do
  if ! dpkg-query -W -f='${Status}' "$package" 2>/dev/null | grep -q '^install ok installed$'; then
    missing="$missing $package"
  fi
done
if [ -n "$missing" ]; then
  printf '缺少系统依赖%s\n' "$missing" >&2
fi

cargo_bin="${CARGO_HOME:-$HOME/.cargo}/bin"
runtime="$(pwd -P)/src-tauri/target/research-runtime"
rust_version=1.100.0
export PATH="$PATH:$cargo_bin:$runtime"
export RUSTUP_AUTO_INSTALL=0

minimum_version() {
  printf '%s\n' "$1" | awk -F. -v major="$2" -v minor="$3" '
    $1 ~ /^[0-9]+$/ && $2 ~ /^[0-9]+$/ {
      meets = $1 > major || ($1 == major && $2 >= minor)
    }
    END { exit !meets }
  '
}
node_ok() {
  version=$(node --version 2>/dev/null) &&
    minimum_version "${version#v}" 22 20 && npm --version >/dev/null 2>&1
}
rust_ok() {
  version=$(rustc --version 2>/dev/null) || return 1
  version=${version#rustc }
  minimum_version "${version%% *}" 1 95 && cargo --version >/dev/null 2>&1
}
find_rust() {
  if rust_ok; then return 0; fi
  compiler=$(rustup which --toolchain "$rust_version" rustc 2>/dev/null) || return 1
  compiler_dir=$(dirname "$compiler")
  (export PATH="$compiler_dir:$PATH"; rust_ok) || return 1
  export PATH="$compiler_dir:$PATH"
}
sandbox_ok() {
  /usr/bin/bwrap --unshare-all --die-with-parent --ro-bind / / -- /usr/bin/true >/dev/null 2>&1
}
as_root() {
  if [ "$(id -u)" = 0 ]; then "$@"; else sudo "$@"; fi
}
prepare_sandbox() {
  if sandbox_ok; then return; fi
  profile=/etc/apparmor.d/quant-workbench-bubblewrap
  source=scripts/ubuntu24-bubblewrap.apparmor
  if [ "$(cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns 2>/dev/null || true)" != 1 ] ||
    ! command -v apparmor_parser >/dev/null 2>&1; then
    printf '%s\n' '无法创建隔离回测所需的命名空间。' >&2
    exit 1
  fi
  if [ -e "$profile" ]; then
    if ! cmp -s "$source" "$profile"; then
      printf '保留现有 AppArmor 配置 %s，请核对 bubblewrap 的 userns 权限。\n' "$profile" >&2
      exit 1
    fi
  else
    as_root apparmor_parser -Q "$source"
    as_root install -o root -g root -m 0644 "$source" "$profile"
  fi
  as_root apparmor_parser -r "$profile"
  sandbox_ok || { printf '%s\n' 'AppArmor 配置加载后仍无法启动隔离回测。' >&2; exit 1; }
}
if [ "${1:-}" = --check ]; then
  result=0
  [ -z "$missing" ] || result=1
  node_ok || { printf '%s\n' '缺少 Node.js 22.20+ 或 npm。' >&2; result=1; }
  find_rust || { printf '%s\n' '缺少 Rust 1.95+ 或 Cargo。' >&2; result=1; }
  sandbox_ok || { printf '%s\n' '隔离回测所需的 bubblewrap 命名空间当前不可用。' >&2; result=1; }
  if [ "$result" = 0 ]; then printf '%s\n' '环境检查通过。'; fi
  exit "$result"
fi

if [ -n "$missing" ]; then
  as_root apt-get update
  as_root apt-get install -y $missing
fi
prepare_sandbox
if ! node_ok; then
  sh scripts/prepare-research-node.sh --with-npm
  export PATH="$runtime:$PATH"
  node_ok
fi
if ! find_rust; then
  if ! command -v rustup >/dev/null 2>&1; then
    installer=$(mktemp)
    trap 'rm -f "$installer"' EXIT
    curl --proto '=https' --proto-redir '=https' --tlsv1.2 --fail --silent --show-error --location \
      --retry 2 --retry-all-errors --connect-timeout 15 https://sh.rustup.rs --output "$installer"
    sh "$installer" -y --profile minimal --default-toolchain none --no-modify-path
  fi
  rustup toolchain install "$rust_version" --profile minimal --no-self-update
  find_rust
fi
npm ci --include=dev --include=optional --no-audit --no-fund
npm run workbench:install
