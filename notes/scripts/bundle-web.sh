#!/bin/bash
set -euo pipefail
if [[ $# -lt 1 || $# -gt 2 || (${2:-} != '' && ${2:-} != --student) ]]; then
  printf 'Usage: %s OUTPUT_DIRECTORY [--student]\n' "$0" >&2
  exit 2
fi
edition=''
if [[ ${2:-} == --student ]]; then edition=' data-edition="student"'; fi
source_dir="$(cd "$(dirname "$0")/.." && pwd)"
output="$1"
temp="$(mktemp -d)"
trap 'rm -rf "$temp"' EXIT
cache="$(printenv NOTES_VENDOR_CACHE || true)"
if [[ -z "$cache" ]]; then cache="$temp"; fi
mkdir -p "$output/vendor/pdfjs" "$output/vendor/katex"

package() {
  local name="$1" url="$2" checksum="$3"
  if [[ ! -f "$cache/$name.tgz" ]]; then
    curl --fail --silent --show-error --location --retry 2 "$url" -o "$cache/$name.tgz"
  fi
  printf '%s  %s\n' "$checksum" "$cache/$name.tgz" | shasum -a 256 --check --status
  mkdir -p "$temp/$name"
  tar -xzf "$cache/$name.tgz" --strip-components 1 -C "$temp/$name"
}
package pdfjs https://registry.npmjs.org/pdfjs-dist/-/pdfjs-dist-6.5.438.tgz 7461aefcd27c4ef0dd76f9ca5760f09466eb6b3f934432670c12132e7b3d6faa
package katex https://registry.npmjs.org/katex/-/katex-0.19.1.tgz 24da5a599eb2fcede2e270b99a6ff48bca816beecc95feeb84e8cccbd1bb34fd

for item in js style.css python-editor.css icon.svg manifest.webmanifest; do cp -R "$source_dir/$item" "$output/"; done
if [[ -z "$edition" ]]; then
  package pyodide https://registry.npmjs.org/pyodide/-/pyodide-0.28.3.tgz bc3accb122c2c5d840b26ce56b100a21ab94aea4fe387a5b5c072ec6a88b7a62
  python3 "$source_dir/scripts/bundle-python.py" "$temp/pyodide" "$cache" "$output/vendor/python"
  cp -R "$source_dir/python" "$output/"
else
  printf '%s\n' "export function pythonWorkspace() { throw new Error('В ученической версии доступен просмотр блокнота.'); }" > "$output/js/python-workspace.js"
  for module in jupyter-kernel python-kernel python-editor python-output python-stepik python-turtle; do
    rm -f "$output/js/$module.js"
  done
fi
sed -e "s|<html lang=\"ru\">|<html lang=\"ru\" data-bundled=\"true\"${edition}>|" \
    -e 's|https://cdn.jsdelivr.net/npm/katex@0.19.1/dist/|vendor/katex/|g' \
    "$source_dir/index.html" > "$output/index.html"
for item in cmaps standard_fonts wasm LICENSE; do cp -R "$temp/pdfjs/$item" "$output/vendor/pdfjs/"; done
mkdir -p "$output/vendor/pdfjs/legacy/build"
cp "$temp/pdfjs/legacy/build/pdf.mjs" "$temp/pdfjs/legacy/build/pdf.worker.mjs" "$output/vendor/pdfjs/legacy/build/"
for item in katex.min.js katex.min.css fonts; do cp -R "$temp/katex/dist/$item" "$output/vendor/katex/"; done
cp "$temp/katex/LICENSE" "$output/vendor/katex/"

# PDF.js fetches code maps and codecs on demand. KaTeX does the same for
# fonts. Include these package-relative URLs before the first offline launch.
resource_list="$temp/offline-files"
(
  cd "$output"
  for resource in vendor/pdfjs/cmaps/* vendor/pdfjs/standard_fonts/* vendor/pdfjs/wasm/* vendor/katex/fonts/* vendor/python/*; do
    if [[ -f "$resource" ]]; then printf '  "./%s",\n' "$resource"; fi
  done
) > "$resource_list"
# Changing only an imported module must install a fresh worker and populate
# its own cache while the previous version is still open in another window.
shell_version="$(
  cd "$output"
  {
    shasum -a 256 index.html style.css python-editor.css icon.svg manifest.webmanifest js/*.js js/vendor/pdf-lib.js
    if [[ -d python ]]; then
      find python -type f -print | LC_ALL=C sort | while IFS= read -r file; do shasum -a 256 "$file"; done
    fi
    cat "$source_dir/sw.js" "$source_dir/scripts/bundle-web.sh" | shasum -a 256
  } | shasum -a 256 | cut -c1-20
)"
awk -v resource_list="$resource_list" -v shell_version="$shell_version" '
  /^const shell = / {printf "const shell = shellPrefix + \"%s\";\n", shell_version; next}
  /^const bundled = false;/ {print "const bundled = true;"; next}
  /^const bundledFiles = / {
    print "const bundledFiles = ["
    while ((getline resource < resource_list) > 0) print resource
    close(resource_list)
    print "];"
    next
  }
  {print}
' "$source_dir/sw.js" > "$output/sw.js"
