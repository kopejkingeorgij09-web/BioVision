#!/bin/bash
set -euo pipefail

source_dir="$(cd "$(dirname "$0")/.." && pwd)"
destination="${1:-$source_dir/dist}"
mkdir -p "$destination"
build="$(mktemp -d)"
ready="$(mktemp -d "$destination/.polya-install.XXXXXX")"
trap 'rm -rf "$build" "$ready"' EXIT

# Signing in the temporary directory avoids Finder metadata that the Desktop
# file provider can attach to an application bundle while it is being built.
app="$build/Polya.app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources/Web"
cp "$source_dir/macos/Info.plist" "$app/Contents/Info.plist"
bash "$source_dir/scripts/bundle-web.sh" "$app/Contents/Resources/Web"
xcrun swift -module-cache-path "$build/swift-cache" "$source_dir/scripts/render-icon.swift" \
    "$source_dir/icon.svg" "$app/Contents/Resources/Polya.icns"
for arch in arm64 x86_64; do
  xcrun swiftc -O -target "$arch-apple-macosx13.0" -module-cache-path "$build/swift-cache" \
    "$source_dir"/macos/*.swift -o "$build/Polya-$arch"
done
xcrun lipo -create "$build/Polya-arm64" "$build/Polya-x86_64" -output "$app/Contents/MacOS/Polya"
codesign --force --sign - "$app"
codesign --verify --strict "$app"
ditto -c -k --norsrc --noextattr --keepParent "$app" "$ready/Polya-macOS.zip"
# Verify the distributed archive on extraction. A synced Desktop may attach
# FinderInfo to the local .app at any time, independently of the signed contents.
ditto -x -k "$ready/Polya-macOS.zip" "$build/archive"
codesign --verify --deep --strict "$build/archive/Polya.app"
ditto --norsrc --noextattr "$app" "$ready/Polya.app"
codesign --verify --deep "$ready/Polya.app"

if [[ -e "$destination/Polya.app" ]]; then mv "$destination/Polya.app" "$ready/previous.app"; fi
if ! mv "$ready/Polya.app" "$destination/Polya.app"; then
  if [[ -e "$ready/previous.app" ]]; then mv "$ready/previous.app" "$destination/Polya.app"; fi
  exit 1
fi
mv -f "$ready/Polya-macOS.zip" "$destination/Polya-macOS.zip"
codesign --verify --deep "$destination/Polya.app"
