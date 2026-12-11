#!/bin/sh
set -eu

fail() {
  printf '错误：%s\n' "$*" >&2
  exit 1
}

app=$1
app_name="$4.app"
browser_name="$4 Browser.app"
legacy_app_name='Quant Workbench.app'
legacy_browser_name='Quant Workbench Browser.app'
bundle_id=$5
browser_id="$bundle_id.browser-launcher"
mkdir -p "$3"
menu_dir=$(cd "$3" && pwd -P)
menu_app="$menu_dir/$app_name"
menu_browser="$menu_dir/$browser_name"

requested_dir=$(node -p 'require("node:path").resolve(process.argv[1])' -- "$2")
case "$requested_dir/" in
  "$menu_app/"*|"$menu_browser/"*|"$3/$app_name/"*|"$3/$browser_name/"*)
    fail '安装目录不能位于工作台应用包内部。' ;;
  */"$legacy_app_name/"*|*/"$legacy_browser_name/"*)
    fail '安装目录不能位于旧版工作台应用包内部。' ;;
  "$menu_dir/.quant-workbench-install/"*|"$3/.quant-workbench-install/"*)
    fail '请选择应用暂存目录之外的位置。' ;;
esac
mkdir -p "$requested_dir"
install_dir=$(cd "$requested_dir" && pwd -P)
destination="$install_dir/$app_name"
browser_destination="$install_dir/$browser_name"

case "$install_dir/" in
  "$menu_app/"*|"$menu_browser/"*) fail '安装目录不能位于工作台应用包内部。' ;;
  */"$legacy_app_name/"*|*/"$legacy_browser_name/"*) fail '安装目录不能位于旧版工作台应用包内部。' ;;
  "$menu_dir/.quant-workbench-install/"*) fail '请选择应用暂存目录之外的位置。' ;;
esac

entry_exists() {
  [ -e "$1" ] || [ -L "$1" ]
}

bundle_identifier() {
  /usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$1/Contents/Info.plist" 2>/dev/null
}

verify_entry() {
  entry_exists "$1" || return 0
  if [ -L "$1" ] && [ "$3" = bundle ]; then
    fail "安装路径已被符号链接占用 $1。"
  fi
  [ "$(bundle_identifier "$1")" = "$2" ] || fail "路径已被其他文件占用 $1。"
}

backup_entry() {
  if entry_exists "$1"; then mv "$1" "$2" || fail "无法备份 $1。"; fi
}

restore_entry() {
  if [ "$publishing" = 1 ] && ! entry_exists "$2"; then
    mv "$1" "$2" || return 1
  fi
  if entry_exists "$3"; then
    ! entry_exists "$1" && mv "$3" "$1" || return 1
  fi
}

prepare_legacy_entry() {
  [ "$(bundle_identifier "$1")" = "$4" ] || return 0
  mkdir "$2" || return 1
  ln -s "$3" "$2/new" || return 1
  chflags -h hidden "$2/new" 2>/dev/null || :
}

publish_legacy_entry() {
  [ -d "$2" ] || return 0
  backup_entry "$1" "$2/previous"
  mv "$2/new" "$1" || fail "无法更新旧版入口 $1。"
}

restore_legacy_entry() {
  [ -d "$2" ] || return 0
  restore_entry "$1" "$2/new" "$2/previous"
}

legacy_entries() {
  [ "$app_name" != "$legacy_app_name" ] || return 0
  legacy_failed=0
  "$1" "$2/$legacy_app_name" "$3/legacy-app" "$4" "$bundle_id" || legacy_failed=1
  "$1" "$2/$legacy_browser_name" "$3/legacy-browser" "$5" "$browser_id" || legacy_failed=1
  [ "$legacy_failed" = 0 ]
}

stage=
menu_stage=
publishing=0
installed=0
cleanup() {
  if [ -n "$stage" ] && [ "$installed" = 0 ]; then
    restore_failed=0
    if [ "$stage" != "$menu_stage" ]; then
      legacy_entries restore_legacy_entry "$menu_dir" "$menu_stage" "$menu_app" "$menu_browser" || restore_failed=1
      restore_entry "$menu_app" "$menu_stage/new-app" "$menu_stage/old-app" || restore_failed=1
      restore_entry "$menu_browser" "$menu_stage/new-browser" "$menu_stage/old-browser" || restore_failed=1
    fi
    legacy_entries restore_legacy_entry "$install_dir" "$stage" "$destination" "$browser_destination" || restore_failed=1
    restore_entry "$destination" "$stage/new.app" "$stage/old-app" || restore_failed=1
    restore_entry "$browser_destination" "$stage/$browser_name" "$stage/old-browser" || restore_failed=1
    if [ "$restore_failed" = 1 ]; then
      printf '无法恢复原有安装，请查看暂存目录 %s 和 %s。\n' "$stage" "$menu_stage" >&2
      return
    fi
  fi
  [ -z "$stage" ] || rm -rf "$stage"
  [ -z "$menu_stage" ] || [ "$stage" = "$menu_stage" ] || rm -rf "$menu_stage"
}

trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

mkdir "$menu_dir/.quant-workbench-install" || fail "无法锁定应用目录 $menu_dir。"
menu_stage="$menu_dir/.quant-workbench-install"
if [ "$install_dir" = "$menu_dir" ]; then
  stage="$menu_stage"
else
  mkdir "$install_dir/.quant-workbench-install" || fail "无法锁定安装目录 $install_dir。"
  stage="$install_dir/.quant-workbench-install"
  verify_entry "$destination" "$bundle_id" bundle
  verify_entry "$browser_destination" "$browser_id" bundle
fi
verify_entry "$menu_app" "$bundle_id" launcher
verify_entry "$menu_browser" "$browser_id" launcher

ditto "$app" "$stage/new.app" || fail '复制新 App 失败，已有 App 保留。'
[ "$(bundle_identifier "$stage/new.app")" = "$bundle_id" ] &&
  codesign --verify --deep --strict "$stage/new.app" ||
  fail 'App 标识或签名校验失败，已有 App 保留。'

app_name_literal=$(node -p 'JSON.stringify(process.argv[1])' -- "$app_name")
/usr/bin/osacompile -o "$stage/$browser_name" -e "property workbenchBundleName : $app_name_literal" \
  -e "$(cat "$(dirname "$0")/macos-browser-launcher.applescript")" || fail '无法生成网页启动器。'
/usr/libexec/PlistBuddy -c "Add :CFBundleIdentifier string $browser_id" \
  -c 'Add :LSUIElement bool true' "$stage/$browser_name/Contents/Info.plist" &&
  codesign --force --sign - "$stage/$browser_name" &&
  codesign --verify --deep --strict "$stage/$browser_name" || fail '网页启动器签名校验失败。'

if [ -n "${WORKBENCH_UPDATE_FROM_VERSION:-}" ]; then
  installed_version=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$destination/Contents/Info.plist")
  [ "$installed_version" = "$WORKBENCH_UPDATE_FROM_VERSION" ] || fail '已安装版本发生变化，请重新检查升级。'
fi
node "$(dirname "$0")/await-workbench-update.mjs" || fail '工作台未能退出，已有安装已保留。'

if [ "$stage" != "$menu_stage" ]; then
  ln -s "$destination" "$menu_stage/new-app"
  ln -s "$browser_destination" "$menu_stage/new-browser"
  legacy_entries prepare_legacy_entry "$menu_dir" "$menu_stage" "$menu_app" "$menu_browser" ||
    fail '无法暂存旧版访达入口。'
  backup_entry "$menu_app" "$menu_stage/old-app"
  backup_entry "$menu_browser" "$menu_stage/old-browser"
fi
legacy_entries prepare_legacy_entry "$install_dir" "$stage" "$destination" "$browser_destination" ||
  fail '无法暂存旧版工作台入口。'
backup_entry "$destination" "$stage/old-app"
backup_entry "$browser_destination" "$stage/old-browser"

publishing=1
mv "$stage/new.app" "$destination" || fail '无法安装新 App。'
mv "$stage/$browser_name" "$browser_destination" || fail '无法安装网页启动器。'
if [ "$stage" != "$menu_stage" ]; then
  mv "$menu_stage/new-app" "$menu_app" || fail '无法发布桌面快捷入口。'
  mv "$menu_stage/new-browser" "$menu_browser" || fail '无法发布网页快捷入口。'
  legacy_entries publish_legacy_entry "$menu_dir" "$menu_stage" "$menu_app" "$menu_browser"
fi
legacy_entries publish_legacy_entry "$install_dir" "$stage" "$destination" "$browser_destination"
installed=1

printf '安装完成 %s\n' "$destination"
printf '在访达双击 %s 打开网页版。\n' "$menu_browser"
quoted_menu_app=$(printf '%s' "$menu_app" | sed "s/'/'\\\\''/g")
printf "可在访达打开，或执行 open '%s'\n" "$quoted_menu_app"
