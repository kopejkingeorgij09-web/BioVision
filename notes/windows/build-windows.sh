#!/bin/bash
set -euo pipefail
if [[ $# != 2 ]]; then
  echo 'Usage: ELECTRON_WIN_ZIP=... MAKENSIS=... build-windows.sh SHARED_NOTES EMPTY_OUTPUT_DIR' >&2
  exit 2
fi
src="$(cd "$(dirname "$0")" && pwd)"
shared="$(cd "$1" && pwd)"
mkdir -p "$2"
out="$(cd "$2" && pwd)"
if [[ -n "$(ls -A "$out")" ]]; then echo 'Output directory must be empty.' >&2; exit 2; fi
runtime="${ELECTRON_WIN_ZIP:-$out/electron-v45.6.0-win32-x64.zip}"
if [[ ! -f "$runtime" ]]; then
  curl -fLsS --retry 2 -o "$runtime" 'https://github.com/electron/electron/releases/download/v45.6.0/electron-v45.6.0-win32-x64.zip'
fi
printf '%s  %s\n' 'db3d574a51ccedc5b113002b364a9f5d89def2764dc42f9c3bbcf4fb49759ce9' "$runtime" | shasum -a 256 --check --status
payload="$out/PolyaStudent"
mkdir -p "$payload"
unzip -q "$runtime" -d "$payload"
if [[ ! -d "$src/build-tools/node_modules/resedit" ]]; then npm ci --prefix "$src/build-tools" --ignore-scripts --no-audit --no-fund; fi
node "$src/build-tools/brand.mjs" "$payload/electron.exe" "$payload/PolyaStudent.exe" "$src/PolyaStudent.ico"
rm "$payload/electron.exe" "$payload/resources/default_app.asar"
mv "$payload/electron_wer.dll" "$payload/PolyaStudent_wer.dll"
mkdir -p "$payload/resources/app"
cp "$src/app/main.cjs" "$src/app/preload.cjs" "$src/app/package.json" "$payload/resources/app/"
bash "$shared/scripts/bundle-web.sh" "$payload/resources/app/Web" --student
setup="$out/Polya-Student-Windows-x64-1.1.2.exe"
"${MAKENSIS:-makensis}" -WX -V3 "-DAPP_DIR=$payload" "-DOUT_FILE=$setup" -DAPP_VERSION=1.1.2 "$src/installer.nsi"
shasum -a 256 "$setup"
