"""Run only on a fresh isolated emulator. The target APK is installed by the app updater."""
import argparse
import re
import subprocess
import time
import xml.etree.ElementTree as ET
from pathlib import Path

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("serial", help="Serial of the dedicated fresh emulator, for example emulator-5554")
parser.add_argument("previous_apk", type=Path)
parser.add_argument("expected_version")
parser.add_argument("expected_build", type=int)
args = parser.parse_args()
package = "org.biovision.zovlesa"
marker = "UpgradeSmoke123"


def adb(*command, timeout=30):
    return subprocess.check_output(["adb", "-s", args.serial, *map(str, command)], text=True, timeout=timeout)


def hierarchy():
    adb("shell", "uiautomator", "dump", "/sdcard/zov-updater-smoke.xml", timeout=12)
    return ET.fromstring(adb("exec-out", "cat", "/sdcard/zov-updater-smoke.xml", timeout=8))


def bounds(node):
    return list(map(int, re.findall(r"\d+", node.get("bounds", ""))))


def nodes(labels, editor=False, content_only=False):
    ui = hierarchy()
    accepted = {label.casefold() for label in labels}
    web = next((node for node in ui.iter("node") if node.get("class") == "android.webkit.WebView"), None)
    if web is not None and content_only:
        _, top, _, bottom = bounds(web)
        visible_top = top + (bottom - top) // 10
        visible_bottom = bottom - (bottom - top) // 7
    else:
        visible_top, visible_bottom = 0, float("inf")
    result = []
    for node in ui.iter("node"):
        named = any(node.get(attr, "").strip().casefold() in accepted for attr in ("text", "content-desc"))
        editable = editor and node.get("class") == "android.widget.EditText"
        if not named and not editable:
            continue
        coords = bounds(node)
        if len(coords) == 4:
            left, top, right, bottom = coords
            center_y = (top + bottom) // 2
            if right > left and bottom > top and visible_top < center_y < visible_bottom:
                result.append(((left + right) // 2, center_y))
    return sorted(result, key=lambda point: point[1])


def wait_for(*labels, timeout=35, scroll=False, editor=False, content_only=False, last=False):
    deadline = time.monotonic() + timeout
    tries = 0
    while time.monotonic() < deadline:
        try:
            visible = nodes(labels, editor, content_only)
        except (subprocess.CalledProcessError, subprocess.TimeoutExpired, ET.ParseError):
            visible = []
        if visible:
            return visible[-1 if last else 0]
        if scroll:
            screen = re.findall(r"(\d+)x(\d+)", adb("shell", "wm", "size"))
            width, height = map(int, screen[-1])
            lower, upper = 3 * height // 4, height // 3
            if tries % 6 >= 3:
                lower, upper = upper, lower
            adb("shell", "input", "swipe", width // 2, lower, width // 2, upper, 340)
        tries += 1
        time.sleep(0.7)
    raise RuntimeError(f"No visible control among {labels!r}")


def tap(*labels, **kwargs):
    point = wait_for(*labels, **kwargs)
    print(f"Tapping {labels[0]} at {point}", flush=True)
    adb("shell", "input", "tap", *point)


def capture(name):
    path = Path("/tmp/widget-previews/update-smoke") / (name + ".xml")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(ET.tostring(hierarchy(), encoding="unicode"))


def version():
    info = adb("shell", "dumpsys", "package", package)
    name = re.search(r"versionName=([^\s]+)", info).group(1)
    build = int(re.search(r"versionCode=(\d+)", info).group(1))
    return name, build


def step(message):
    print(message, flush=True)


if not re.fullmatch(r"emulator-\d+", args.serial) or adb("shell", "getprop", "ro.kernel.qemu").strip() != "1":
    raise RuntimeError("Only a dedicated Android emulator is accepted")
if package in adb("shell", "pm", "list", "packages", package):
    raise RuntimeError("Use another fresh emulator. This script never removes an installed package.")

step("Installing the previous published APK on a fresh emulator")
assert "Success" in adb("install", args.previous_apk, timeout=90)
starting = version()
assert starting == ("1.5.33", 41), f"Unexpected prior package: {starting}"
expected = (args.expected_version, args.expected_build)
adb("shell", "input", "keyevent", "82")
# Give only the old app permission to open the installer. The update still requires the system confirmation.
adb("shell", "appops", "set", package, "REQUEST_INSTALL_PACKAGES", "allow")
adb("shell", "am", "start", "-W", "-n", package + "/.MainActivity")
step("Creating a synthetic note on the old version")
tap("Заметки")
tap("Текст записи", editor=True)
adb("shell", "input", "text", marker)
wait_for(marker)
tap("Готово")
step("Using the old Settings UI to look up the live update")
tap("Ещё")
tap("Настройки")
wait_for("Обновление приложения", scroll=True)
wait_for("Проверить обновления", scroll=True, content_only=True)
capture("before-check")
tap("Проверить обновления", scroll=True, content_only=True)
wait_for("Доступна версия " + args.expected_version, scroll=True)
capture("offered-update")
step("Downloading through the app and confirming the Android system installer")
tap("Скачать и установить", scroll=True, content_only=True)
tap("Update", "Install", "Обновить", "Установить", timeout=110)
deadline = time.monotonic() + 85
while version() != expected:
    if time.monotonic() > deadline:
        raise RuntimeError("The Android system installer did not activate the offered version")
    time.sleep(1)
step("Opening the upgraded app from the Android confirmation screen")
wait_for("App installed.", "Приложение установлено.")
capture("system-installed")
tap("Open", "Открыть")
tap("Сегодня", last=True)
step("Verifying the original note in the updated app")
tap("Заметки", "Заметки, есть запись за сегодня", content_only=True)
wait_for(marker)
capture("preserved-note")
step(f"Verified the live Settings updater from {starting} to {expected}, including system confirmation and the original note")
