#!/bin/sh
set -eu

with_npm=${1:-}
case "$with_npm" in ''|--with-npm) ;; *) exit 2 ;; esac

version=24.22.3
case "$(uname -s)" in
  Darwin) platform=darwin ;;
  Linux) platform=linux ;;
  *) echo "Unsupported research runtime platform" >&2; exit 1 ;;
esac
case "${TAURI_ENV_TARGET_TRIPLE:-${CARGO_BUILD_TARGET:-$(uname -m)}}" in
  arm64|aarch64|aarch64-apple-darwin|aarch64-unknown-linux-gnu) arch=arm64 ;;
  x64|x86_64|x86_64-apple-darwin|x86_64-unknown-linux-gnu) arch=x64 ;;
  *) echo "Unsupported research runtime architecture" >&2; exit 1 ;;
esac
case "$platform-$arch" in
  darwin-arm64) checksum=ff6e17d4874b76d272212b908cc020d6e815fba5a6c7eaaa06add725840307fd ;;
  darwin-x64) checksum=977614af0504c81045e7fd85596dbca0e5f951b96681516dadafedcca8c447f7 ;;
  linux-arm64) checksum=261af2af250dfd7e9f25cf151d1b2713a0adf8f10a9ad116c4947f68627affe8 ;;
  linux-x64) checksum=061ec3e3062115705b56b51fa9cc330ab50d34b6969387d4e4b1a50c6809acc2 ;;
esac

runtime=src-tauri/target/research-runtime
archive_dir="node-v$version-$platform-$arch"
if [ -x "$runtime/node" ] && [ -f "$runtime/Node-LICENSE" ] &&
   [ -f "$runtime/version" ] && [ "$(cat "$runtime/version")" = "$archive_dir" ] &&
   { [ -z "$with_npm" ] || [ -x "$runtime/npm" ]; }; then
  exit 0
fi

mkdir -p "$runtime"
temporary=$(mktemp -d "$runtime/.node.XXXXXX")
trap 'rm -rf "$temporary"' EXIT
archive="$archive_dir.tar.gz"
curl --fail --silent --show-error --location --retry 2 \
  "https://nodejs.org/dist/v$version/$archive" --output "$temporary/$archive"
(
  cd "$temporary"
  if [ "$platform" = linux ]; then
    printf '%s  %s\n' "$checksum" "$archive" | sha256sum -c -
  else
    printf '%s  %s\n' "$checksum" "$archive" | shasum -a 256 -c -
  fi
)
set -- "$archive_dir/bin/node" "$archive_dir/LICENSE"
if [ -n "$with_npm" ]; then
  set -- "$@" "$archive_dir/lib/node_modules/npm"
fi
tar -xzf "$temporary/$archive" -C "$temporary" "$@"
if [ -n "$with_npm" ]; then
  mkdir -p "$runtime/node_modules"
  rm -rf "$runtime/node_modules/npm"
  mv "$temporary/$archive_dir/lib/node_modules/npm" "$runtime/node_modules/npm"
  ln -sf node_modules/npm/bin/npm-cli.js "$runtime/npm"
fi
mv "$temporary/$archive_dir/bin/node" "$runtime/node"
mv "$temporary/$archive_dir/LICENSE" "$runtime/Node-LICENSE"
printf '%s\n' "$archive_dir" > "$runtime/version"
