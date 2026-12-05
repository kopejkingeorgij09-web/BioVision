#!/usr/bin/env bash
set -u
report="/tmp/widget-previews/update-smoke"
mkdir -p "$report"
serial="$(adb devices | awk '/^emulator-[0-9]+[[:space:]]+device([[:space:]]|$)/ { print $1 }')"
if ! [[ "$serial" =~ ^emulator-[0-9]+$ ]]; then
    echo "Expected exactly one newly started emulator"
    exit 1
fi
python3 .github/qa/android-live-updater-smoke.py "$serial" releases/zov-lesa/Zov-Lesa-Android-1.5.33.apk 1.5.34 42 2>&1 | tee "$report/test.log"
result=${PIPESTATUS[0]}
adb -s "$serial" exec-out screencap -p > "$report/final-screen.png" || true
adb -s "$serial" shell uiautomator dump /sdcard/zov-updater-final.xml || true
adb -s "$serial" exec-out cat /sdcard/zov-updater-final.xml > "$report/final-ui.xml" || true
adb -s "$serial" shell dumpsys package org.biovision.zovlesa > "$report/installed-package.txt" || true
adb -s "$serial" logcat -d -t 2000 > "$report/logcat.txt" || true
exit "$result"
