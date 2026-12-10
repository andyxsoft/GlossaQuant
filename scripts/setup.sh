#!/bin/sh
set -eu

usage() {
  printf '%s\n' '用法：sh scripts/setup.sh [--check]' \
    '默认检测环境、构建并安装 App。--check 只检测。' \
    '安装目录默认为 ~/Applications，可通过 WORKBENCH_INSTALL_DIR 指定绝对路径。'
}

fail() {
  printf '错误：%s\n' "$*" >&2
  exit 1
}

case "${1:-}" in
  --help|-h) usage; exit 0 ;;
  ''|--check) [ "$#" -le 1 ] || { usage >&2; exit 2; } ;;
  *) usage >&2; exit 2 ;;
esac
mode=${1:-install}

cd "$(dirname "$0")/.."
repo=$(pwd -P)
target="$repo/src-tauri/target"
runtime="$target/research-runtime"
cargo_bin="${CARGO_HOME:-$HOME/.cargo}/bin"
rust_version=1.100.0
export PATH="$PATH:$cargo_bin"
export RUSTUP_AUTO_INSTALL=0

version_at_least() {
  printf '%s\n' "$1" | awk -F. -v major="$2" -v minor="$3" '
    $1 ~ /^[0-9]+$/ && $2 ~ /^[0-9]+$/ {
      meets = $1 > major || ($1 == major && $2 >= minor)
    }
    END { exit !meets }
  '
}

node_ready() {
  node_release=$(node --version 2>/dev/null) &&
    version_at_least "${node_release#v}" 22 20 &&
    npm_release=$(npm --version 2>/dev/null) &&
    version_at_least "$npm_release" 9 0
}

find_node() {
  if node_ready; then return 0; fi
  [ -x "$runtime/node" ] && [ -x "$runtime/npm" ] &&
    (export PATH="$runtime:$PATH"; node_ready) || return 1
  export PATH="$runtime:$PATH"
  node_ready
}

rust_ready() {
  rust_release=$(rustc --version 2>/dev/null) || return 1
  rust_release=${rust_release#rustc }
  version_at_least "${rust_release%% *}" 1 95 &&
    cargo --version >/dev/null 2>&1
}

find_rustup_toolchain() {
  compiler=$(rustup which "$@" rustc 2>/dev/null) || return 1
  toolchain_bin=$(dirname "$compiler")
  (export PATH="$toolchain_bin:$PATH"; rust_ready) || return 1
  export PATH="$toolchain_bin:$PATH"
}

find_rust() {
  rust_ready || find_rustup_toolchain ||
    find_rustup_toolchain --toolchain "$rust_version" ||
    find_rustup_toolchain --toolchain stable
}

[ "$(uname -s)" = Darwin ] || fail '桌面安装支持 macOS 13.5 或更新版本。'
mac_version=$(sw_vers -productVersion)
# sw_vers normally includes a minor version. Accept a bare major version too.
case "$mac_version" in *.*) ;; *) mac_version="$mac_version.0" ;; esac
version_at_least "$mac_version" 13 5 || fail '桌面安装需要 macOS 13.5 或更新版本。'
architecture=$(uname -m)
case "$architecture" in
  arm64|x86_64) printf '通过 macOS %s (%s)\n' "$mac_version" "$architecture" ;;
  *) fail "不支持的 Mac 架构 ${architecture}。" ;;
esac

missing_source=0
for input in package.json package-lock.json src-tauri/Cargo.toml src-tauri/Cargo.lock \
  src-tauri/tauri.conf.json scripts/macos-browser-launcher.applescript skills/quant-workbench/SKILL.md \
  skills/pine-script-authoring/SKILL.md skills/quant-backtest-run/SKILL.md \
  skills/quant-backtest-audit/SKILL.md; do
  if [ ! -r "$input" ]; then
    printf '缺少源码文件 %s\n' "$input" >&2
    missing_source=1
  fi
done
[ "$missing_source" = 0 ] || fail '请使用完整的源码检出。'
printf '%s\n' '通过 源码锁文件和打包资源'

missing_xcode=0
if xcrun --find clang >/dev/null 2>&1 && xcrun --sdk macosx --show-sdk-path >/dev/null 2>&1; then
  printf '%s\n' '通过 Apple 命令行工具和 macOS SDK'
else
  printf '%s\n' '缺少可用的 Apple 命令行工具。运行 xcode-select --install 完成系统安装。' >&2
  missing_xcode=1
fi

missing_node=0
if find_node; then
  printf '通过 Node.js %s / npm %s\n' "$node_release" "$npm_release"
else
  printf '%s\n' '缺少 Node.js 22.20+ 或 npm 9+。安装模式可准备仓库内的工具。' >&2
  missing_node=1
fi

missing_rust=0
if find_rust; then
  printf '通过 %s / %s\n' "$(rustc --version)" "$(cargo --version)"
else
  printf '%s\n' '缺少 Rust 1.95+ 或 Cargo。安装模式可通过 rustup 准备工具链。' >&2
  missing_rust=1
fi

if [ "$mode" = --check ]; then
  [ "$missing_xcode$missing_node$missing_rust" = 000 ] || exit 1
  printf '%s\n' '环境检查通过。'
  exit 0
fi

if [ "$missing_xcode" = 1 ]; then
  xcode-select --install || :
  fail '完成 Apple 工具安装或切换到可用的 SDK 后，请重跑安装命令。'
fi

requested_install_dir=${WORKBENCH_INSTALL_DIR:-"$HOME/Applications"}
case "$requested_install_dir" in
  /*) ;;
  *) fail 'WORKBENCH_INSTALL_DIR 需要使用绝对路径。' ;;
esac

mkdir -p "$target"
build_lock="$target/.workbench-setup"
mkdir "$build_lock" || fail "当前检出已有安装任务。若上次异常退出，确认任务结束后移除 ${build_lock}。"
stage=
installed=0
publishing=0

restore_bundle() {
  if [ "$publishing" = 1 ] && [ ! -e "$2" ]; then
    mv "$1" "$2" || return 1
  fi
  if [ -d "$3" ]; then
    [ ! -e "$1" ] && [ ! -L "$1" ] && mv "$3" "$1" || return 1
  fi
}

cleanup() {
  if [ -n "$stage" ]; then
    if [ "$installed" = 0 ]; then
      restore_failed=0
      restore_bundle "$destination" "$staged_app" "$stage/previous.app" || restore_failed=1
      restore_bundle "$browser_destination" "$staged_browser" "$stage/previous-browser.app" || restore_failed=1
      if [ "$restore_failed" = 1 ]; then
        printf '无法恢复原有安装，请在 %s 中查看备份。\n' "$stage" >&2
        rm -rf "$build_lock"
        return
      fi
    fi
    rm -rf "$stage"
  fi
  rm -rf "$build_lock"
}

trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

unset TAURI_ENV_TARGET_TRIPLE CARGO_BUILD_TARGET
export CARGO_TARGET_DIR="$target"

if [ "$missing_node" = 1 ]; then
  printf '%s\n' '准备 Node.js 和 npm…'
  sh scripts/prepare-research-node.sh --with-npm || fail 'Node.js 或 npm 准备失败，请重试。'
  find_node || fail '无法使用仓库内的 Node.js 和 npm。'
fi

if [ "$missing_rust" = 1 ]; then
  printf '准备 Rust %s…\n' "$rust_version"
  if ! command -v rustup >/dev/null 2>&1; then
    curl --proto '=https' --tlsv1.2 --fail --silent --show-error --location --retry 2 \
      https://sh.rustup.rs --output "$build_lock/rustup-init.sh" ||
      fail '下载 rustup 失败，请检查网络后重试。'
    sh "$build_lock/rustup-init.sh" -y --profile minimal --default-toolchain none --no-modify-path ||
      fail '安装 rustup 失败。'
    export PATH="$cargo_bin:$PATH"
  fi
  rustup toolchain install "$rust_version" --profile minimal --no-self-update ||
    fail 'Rust 工具链安装失败，请检查网络后重试。'
  find_rustup_toolchain --toolchain "$rust_version" || fail '无法使用已安装的 Rust 工具链。'
fi

product_name=$(node -p 'require("./src-tauri/tauri.conf.json").productName')
bundle_id=$(node -p 'require("./src-tauri/tauri.conf.json").identifier')
app="$target/release/bundle/macos/$product_name.app"

printf '%s\n' '安装锁定的项目依赖…'
npm ci --include=dev --no-audit --no-fund || fail 'npm ci 失败，已有 App 保留。'
printf '%s\n' '构建桌面 App…'
npm run desktop:build -- --ci -- --locked || fail '桌面构建失败，已有 App 保留。'
[ -d "$app" ] || fail "未找到桌面构建产物 ${app}。"

printf '%s\n' '准备 OpenPineScript 和 ML4T Backtest…'
if ! command -v uv >/dev/null 2>&1; then
  uv_dir="$target/setup/uv-0.13.5"
  if [ ! -x "$uv_dir/uv" ]; then
    mkdir -p "$uv_dir"
    curl --proto '=https' --tlsv1.2 --fail --silent --show-error --location --retry 2 \
      https://astral.sh/uv/0.13.5/install.sh --output "$build_lock/uv-install.sh" || fail '下载 uv 安装脚本失败。'
    UV_UNMANAGED_INSTALL="$uv_dir" sh "$build_lock/uv-install.sh" || fail '准备 uv 失败。'
  fi
  export WORKBENCH_UV="$uv_dir/uv"
fi
sh scripts/install-research-engines.sh all || fail '独立研究引擎准备失败，已有 App 保留。'

mkdir -p "$requested_install_dir"
install_dir=$(cd "$requested_install_dir" && pwd -P)
destination="$install_dir/$product_name.app"
browser_name="$product_name Browser.app"
browser_destination="$install_dir/$browser_name"
browser_id="$bundle_id.browser-launcher"
staging_dir="$install_dir/.quant-workbench-install"
staged_app="$staging_dir/new.app"
staged_browser="$staging_dir/$browser_name"
mkdir "$staging_dir" || fail "安装目录已有安装任务。若上次异常退出，请检查 $staging_dir 中的暂存包。"
stage="$staging_dir"

bundle_identifier() {
  /usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$1/Contents/Info.plist" 2>/dev/null
}

verify_install_destination() {
  if [ -e "$1" ] || [ -L "$1" ]; then
    [ ! -L "$1" ] && [ "$(bundle_identifier "$1")" = "$2" ] ||
      fail "安装路径已被其他文件占用 $1。"
  fi
}

verify_install_destination "$destination" "$bundle_id"
verify_install_destination "$browser_destination" "$browser_id"

ditto "$app" "$staged_app" || fail '复制新 App 失败，已有 App 保留。'
[ "$(bundle_identifier "$staged_app")" = "$bundle_id" ] &&
  codesign --verify --deep --strict "$staged_app" ||
  fail 'App 标识或签名校验失败，已有 App 保留。'

bundle_name_literal=$(node -p 'JSON.stringify(require("./src-tauri/tauri.conf.json").productName + ".app")')
/usr/bin/osacompile -o "$staged_browser" -e "property workbenchBundleName : $bundle_name_literal" \
  -e "$(cat scripts/macos-browser-launcher.applescript)" ||
  fail '无法生成网页启动器。'
/usr/libexec/PlistBuddy -c "Add :CFBundleIdentifier string $browser_id" \
  -c 'Add :LSUIElement bool true' "$staged_browser/Contents/Info.plist" &&
  codesign --force --sign - "$staged_browser" &&
  codesign --verify --deep --strict "$staged_browser" ||
  fail '网页启动器签名校验失败。'

if [ -d "$destination" ]; then
  mv "$destination" "$stage/previous.app" || fail '无法暂存已有 App。'
fi
if [ -d "$browser_destination" ]; then
  mv "$browser_destination" "$stage/previous-browser.app" || fail '无法暂存已有网页启动器。'
fi
publishing=1
mv "$staged_app" "$destination" || fail '无法安装新 App。'
mv "$staged_browser" "$browser_destination" || fail '无法安装网页启动器。'
installed=1

printf '安装完成 %s\n' "$destination"
printf '在访达双击 %s 打开网页版。\n' "$browser_destination"
quoted_destination=$(printf '%s' "$destination" | sed "s/'/'\\\\''/g")
printf "可在访达打开，或执行 open '%s'\n" "$quoted_destination"
