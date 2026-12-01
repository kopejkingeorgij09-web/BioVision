#!/usr/bin/env bash
set -euo pipefail

android_dir="$(cd "$(dirname "$0")" && pwd)"
repo_dir="$(cd "$android_dir/../.." && pwd)"
sdk="${ANDROID_HOME:?Укажите путь к Android SDK в ANDROID_HOME}"
: "${JAVA_HOME:?Укажите путь к JDK 17 или новее в JAVA_HOME}"
build_tools="$sdk/build-tools/35.0.0"
platform="$sdk/platforms/android-35/android.jar"
out="${1:?Укажите путь к результирующему APK без подписи}"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

mkdir -p "$work/res/mipmap-xxxhdpi" "$work/classes" "$work/dex"
cp -R "$android_dir/res/." "$work/res/"
cp "$repo_dir/icons/icon-192.png" "$work/res/mipmap-xxxhdpi/ic_launcher.png"
"$build_tools/aapt2" compile --dir "$work/res" -o "$work/resources.zip"
"$build_tools/aapt2" link -I "$platform" --manifest "$android_dir/AndroidManifest.xml" \
    -o "$work/package.apk" "$work/resources.zip"

"$JAVA_HOME/bin/javac" --release 8 -classpath "$platform" -d "$work/classes" \
    "$android_dir/src/org/biovision/bioviz/MainActivity.java"
"$JAVA_HOME/bin/jar" cf "$work/classes.jar" -C "$work/classes" .
"$build_tools/d8" --lib "$platform" --min-api 26 --output "$work/dex" "$work/classes.jar"
(cd "$work/dex" && zip -q -0 "$work/package.apk" classes.dex)
"$build_tools/zipalign" -f -p 4 "$work/package.apk" "$out"
