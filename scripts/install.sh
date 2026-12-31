#!/bin/sh

install_workbench() (
  set -eu

  case "$(uname -s)" in
    Darwin) installer=setup.sh ;;
    Linux) installer=setup-linux.sh ;;
    *) printf '%s\n' '此命令支持 macOS 和 Ubuntu。Windows 请使用 PowerShell 安装命令。' >&2; exit 1 ;;
  esac
  [ "$#" -le 1 ] || { printf '%s\n' '一次只能指定一种安装方式。' >&2; exit 2; }

  workbench_temp=$(mktemp -d "${TMPDIR:-/tmp}/quant-workbench.XXXXXXXX")
  trap 'rm -rf -- "$workbench_temp"' EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM

  printf '%s\n' '下载 GlossaQuant 源码包…'
  curl --disable --proto '=https' --proto-redir '=https' --fail --silent --show-error \
    --location --retry 2 --retry-all-errors --connect-timeout 15 --output "$workbench_temp/source.tar.gz" \
    'https://codeload.github.com/andyxsoft/GlossaQuant/tar.gz/refs/heads/main'

  mkdir "$workbench_temp/source"
  tar -xzf "$workbench_temp/source.tar.gz" -C "$workbench_temp/source" --strip-components=1
  cd "$workbench_temp/source"
  if [ "$installer" = setup.sh ]; then
    # The bootstrap and the main archive can be cached independently by GitHub.
    case "${1:-}" in
      '') if [ -f scripts/create-macos-launcher.sh ]; then set -- --browser-only; fi ;;
      --desktop) shift ;;
    esac
  fi
  sh "scripts/$installer" "$@"
)

install_workbench "$@"
