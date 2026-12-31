#!/bin/sh
set -eu

# Native installs launch the adjacent bundle. Standalone installs use an absolute executable path.
launcher=$1
identifier=$2
scripts=$(CDPATH= cd -P "$(dirname "$0")" && pwd)
literal() {
  node -p 'JSON.stringify(process.argv[1])' -- "$1"
}
/usr/bin/osacompile -o "$launcher" \
  -e "property workbenchBundleName : $(literal "$3")" \
  -e "property servicePath : $(literal "${4:-}")" \
  -e "property workspacePath : $(literal "${5:-}")" \
  -e "$(cat "$scripts/macos-browser-launcher.applescript")"

resources="$launcher/Contents/Resources"
cp "$scripts/../src-tauri/icons/icon.icns" "$resources/applet.icns"
# Avoid falling back to the stock AppleScript icon on newer macOS versions.
if [ -f "$resources/Assets.car" ]; then
  unlink "$resources/Assets.car"
  /usr/bin/plutil -remove CFBundleIconName "$launcher/Contents/Info.plist" 2>/dev/null || :
fi
/usr/libexec/PlistBuddy -c "Add :CFBundleIdentifier string $identifier" \
  -c 'Add :LSUIElement bool true' "$launcher/Contents/Info.plist"
codesign --force --sign - "$launcher"
codesign --verify --deep --strict "$launcher"
