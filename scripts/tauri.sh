#!/bin/sh
set -eu

if ! command -v cargo >/dev/null 2>&1 && command -v rustup >/dev/null 2>&1; then
  PATH="$(dirname "$(rustup which cargo)"):$PATH"
  export PATH
fi

exec tauri "$@"
