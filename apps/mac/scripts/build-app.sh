#!/bin/sh
# Builds build/agent-pack.app. Run `npm install` at the repo root first: the fonts come from the web app's packages.
#   scripts/build-app.sh             build
#   scripts/build-app.sh --install   build, then copy to /Applications and open it
set -eu
cd "$(dirname "$0")/.."
root=../..

fonts="@fontsource/dela-gothic-one/files/dela-gothic-one-latin-400-normal.woff2
@fontsource-variable/shantell-sans/files/shantell-sans-latin-wght-normal.woff2
@fontsource/departure-mono/files/departure-mono-latin-400-normal.woff2
@fontsource/jetbrains-mono/files/jetbrains-mono-latin-400-normal.woff2"
for font in $fonts; do
  [ -f "$root/node_modules/$font" ] || { echo "Missing $font. Run npm install at the repo root first." >&2; exit 1; }
done

swift build -c release --product AgentPackMac
bin="$(swift build -c release --show-bin-path)/AgentPackMac"

app=build/agent-pack.app
rm -rf "$app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources/Fonts"
cp "$bin" "$app/Contents/MacOS/AgentPackMac"
for font in $fonts; do
  cp "$root/node_modules/$font" "$app/Contents/Resources/Fonts/"
  # The Open Font License travels with the font.
  cp "$root/node_modules/${font%/files/*}/LICENSE" "$app/Contents/Resources/Fonts/$(basename "${font%/files/*}")-LICENSE"
done

art=$root/packages/cast/src/cast.json
if [ ! -f build/icon.icns ] || [ scripts/make-icon.swift -nt build/icon.icns ] || [ "$art" -nt build/icon.icns ]; then
  rm -rf build/icon.iconset
  swift scripts/make-icon.swift "$art" build/icon.iconset
  iconutil -c icns build/icon.iconset -o build/icon.icns
fi
cp build/icon.icns "$app/Contents/Resources/icon.icns"

version="$(git rev-list --count HEAD 2>/dev/null || echo 1)"
cat > "$app/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleIdentifier</key><string>io.github.egallen15.agent-pack</string>
  <key>CFBundleName</key><string>agent-pack</string>
  <key>CFBundleDisplayName</key><string>agent-pack</string>
  <key>CFBundleExecutable</key><string>AgentPackMac</string>
  <key>CFBundleIconFile</key><string>icon</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>0.1.0</string>
  <key>CFBundleVersion</key><string>$version</string>
  <key>LSMinimumSystemVersion</key><string>14.0</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
</dict>
</plist>
PLIST

# Signed for this Mac only, not for sharing with others.
codesign --force --sign - "$app"
echo "built $PWD/$app"

if [ "${1:-}" = "--install" ]; then
  osascript -e 'if application id "io.github.egallen15.agent-pack" is running then quit application id "io.github.egallen15.agent-pack"' 2>/dev/null || true
  rm -rf /Applications/agent-pack.app
  cp -R "$app" /Applications/
  open /Applications/agent-pack.app
fi
