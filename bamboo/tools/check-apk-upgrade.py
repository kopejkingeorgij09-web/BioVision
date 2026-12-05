"""One-off live settings updater smoke for the isolated GitHub Actions QA branch."""
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess

root = Path(__file__).resolve().parents[2]
assert os.environ.get("GITHUB_ACTIONS") == "true"
assert os.environ.get("GITHUB_REF") == "refs/heads/qa/zov-android-settings-1-5-34-20261205"
old = root / "releases/zov-lesa/Zov-Lesa-Android-1.5.33.apk"
assert hashlib.sha256(old.read_bytes()).hexdigest() == "03e01abf72c9cb20c5fcc08480c2b79c1f64499900245c571616571864a78b90"
url = "https://kopejkingeorgij09-web.github.io/BioVision/releases/zov-lesa/manifest.json"
feed = json.loads(subprocess.check_output(["curl", "-fsSL", "--retry", "2", "-H", "Cache-Control: no-cache", url], text=True))["android"]
assert (feed["version"], feed["build"]) == ("1.5.34", 42), feed

devices = subprocess.check_output(["adb", "devices"], text=True)
serials = re.findall(r"^(emulator-\d+)\s+device\s*$", devices, re.MULTILINE)
assert len(serials) == 1, devices
adb = ["adb", "-s", serials[0]]
assert subprocess.check_output([*adb, "shell", "getprop", "ro.kernel.qemu"], text=True).strip() == "1"
# The standard workflow already completed the debug smoke on this disposable emulator.
# Clear both of its disposable APKs so the old signed app starts with a fresh profile.
for package in ["org.biovision.zovlesa.test", "org.biovision.zovlesa"]:
    assert "Success" in subprocess.check_output([*adb, "uninstall", package], text=True)

subprocess.run(["bash", ".github/qa/android-live-updater-smoke.sh"], cwd=root, check=True)
