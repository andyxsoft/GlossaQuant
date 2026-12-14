#!/bin/sh

install_workbench() (
  set -eu

  case "$(uname -s)" in
    Darwin) installer=setup.sh ;;
    Linux) installer=setup-linux.sh ;;
    *) printf '%s\n' '此命令支持 macOS 和 Ubuntu。Windows 请使用 PowerShell 安装命令。' >&2; exit 1 ;;
  esac

  workbench_temp=$(mktemp -d "${TMPDIR:-/tmp}/quant-workbench.XXXXXXXX")
  trap 'rm -rf -- "$workbench_temp"' EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM

  printf '%s\n' '下载 GlossaQuant 源码包…'
  curl --disable --proto '=https' --proto-redir '=https' --fail --silent --show-error \
    --location --retry 2 --retry-all-errors --connect-timeout 15 --output "$workbench_temp/source.tar.gz" \
    'https://codeload.github.com/andyxsoft/GlossaQuant-Agent/tar.gz/refs/heads/main'

  mkdir "$workbench_temp/source"
  tar -xzf "$workbench_temp/source.tar.gz" -C "$workbench_temp/source" --strip-components=1
  cd "$workbench_temp/source"
  sh "scripts/$installer" "$@"
)

install_workbench "$@"
