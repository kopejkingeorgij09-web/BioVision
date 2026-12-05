import hashlib
import json
import os
import plistlib
import signal
import sqlite3
import subprocess
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from queue import Empty, Queue
from threading import Thread


RELEASE = 'https://kopejkingeorgij09-web.github.io/BioVision/releases/zov-lesa/'
OLD_ZIP = ('https://raw.githubusercontent.com/kopejkingeorgij09-web/BioVision/'
           '5d09280537f4aba09aad359cdbd387c47fef6669/releases/zov-lesa/Zov-Lesa-macOS-1.1.32.zip')
OLD_HASH = '1753f05fe84307b8dd574da6ad3f3826fbabee9a4be209c357397c22935b34a4'
ORIGIN = 'http://127.0.0.1:49191'
APP_NAME = 'Зов леса.app'
events = Queue()


class Progress(BaseHTTPRequestHandler):
    def do_POST(self):
        if self.path != '/progress' or self.headers.get('Origin') != ORIGIN:
            self.send_error(404)
            return
        size = int(self.headers['Content-Length'])
        if size > 4096:
            self.send_error(413)
            return
        events.put(json.loads(self.rfile.read(size)))
        self.send_response(204)
        self.send_header('Access-Control-Allow-Origin', ORIGIN)
        self.end_headers()

    def log_message(self, *_):
        pass


def get(url, timeout=45):
    return run('/usr/bin/curl', '--fail', '--silent', '--show-error', '--location',
               '--header', 'Cache-Control: no-cache', '--max-time', str(timeout),
               url, capture_output=True).stdout


def run(*args, **kwargs):
    return subprocess.run(args, check=True, **kwargs)


def unpack(root, url, expected):
    root.mkdir()
    archive = root / 'package.zip'
    data = get(url)
    assert hashlib.sha256(data).hexdigest() == expected, f'SHA-256 mismatch for {url}'
    archive.write_bytes(data)
    run('/usr/bin/ditto', '-x', '-k', archive, root)
    app = root / APP_NAME
    run('/usr/bin/codesign', '--verify', '--deep', '--strict', app)
    return app


def app_version(app):
    try:
        data = plistlib.loads((app / 'Contents/Info.plist').read_bytes())
    except FileNotFoundError:
        return None
    assert data['CFBundleIdentifier'] == 'org.biovision.zovlesa.mac'
    return data['CFBundleShortVersionString'], str(data['CFBundleVersion'])


def profile_contains(seed):
    base = Path.home() / 'Library/WebKit/org.biovision.zovlesa.mac/WebsiteData'
    for database in base.rglob('*.sqlite3'):
        try:
            with sqlite3.connect(database.as_uri() + '?mode=ro', uri=True) as db:
                row = db.execute("SELECT value FROM ItemTable WHERE key='bamboo-docs'").fetchone()
        except sqlite3.Error:
            continue
        if row:
            value = row[0]
            if isinstance(value, bytes):
                value = value.decode('utf-8', errors='ignore').replace('\0', '')
            if all(word in value for word in (seed['entry'], seed['testing'], seed['legacy'], '<h3>')):
                return True
    return False


def new_pid(executable, first_pid):
    for line in run('/bin/ps', '-ax', '-o', 'pid=', '-o', 'command=', capture_output=True, text=True).stdout.splitlines():
        parts = line.strip().split(maxsplit=1)
        if len(parts) != 2:
            continue
        pid, command = parts
        if int(pid) != first_pid and (command == str(executable) or command.startswith(f'{executable} -psn_')):
            return int(pid)


def wait_for_restart(app, previous, expected, seed):
    executable = app / 'Contents/MacOS/ZovLesa'
    web = app / 'Contents/Resources/Web/bamboo'
    deadline = time.monotonic() + 120
    version = None
    relaunched = None
    while time.monotonic() < deadline:
        try:
            event = events.get(timeout=0.25)
            print(event, flush=True)
            assert event['stage'] != 'fail', event
            assert event['stage'] != 'native-status' or event['detail']['status'] != 'error', event
        except Empty:
            pass
        version = app_version(app)
        if previous.poll() is None or version != ('1.1.33', '39'):
            continue
        relaunched = new_pid(executable, previous.pid)
        if relaunched is None:
            continue
        try:
            html = get(ORIGIN + '/bamboo/index.html', timeout=2)
        except subprocess.CalledProcessError:
            continue
        assert previous.returncode == 0, f'Old macOS application exit code: {previous.returncode}'
        assert html == (web / 'index.html').read_bytes(), 'Restarted process serves different assets'
        assert executable.read_bytes() == (expected / 'Contents/MacOS/ZovLesa').read_bytes(), 'Wrong replacement binary'
        run('/usr/bin/codesign', '--verify', '--deep', '--strict', app)
        assert profile_contains(seed), 'Old formatted note and test journal were not found in the persistent profile'
        print(f'PASS system restart: PID {previous.pid} → {relaunched}, signed build 39, new page served, old records on disk', flush=True)
        return relaunched
    raise SystemExit(f'Update did not restart from its original path: old exit={previous.poll()}, version={version}, new PID={relaunched}')


def main():
    assert os.environ.get('GITHUB_ACTIONS') == 'true' and os.environ.get('RUNNER_OS') == 'macOS'
    scratch = Path(os.environ['RUNNER_TEMP']) / 'zov-update-qa'
    scratch.mkdir()
    release = json.loads(get(RELEASE + 'manifest.json'))['macos']
    assert (release['version'], release['build']) == ('1.1.33', 39), release
    assert release['url'] == RELEASE + 'Zov-Lesa-macOS-1.1.33.zip'
    expected = unpack(scratch / 'reference', release['url'], release['sha256'])
    app = unpack(scratch / 'installed', OLD_ZIP, OLD_HASH)
    assert app_version(expected) == ('1.1.33', '39')
    assert app_version(app) == ('1.1.32', '38')
    script = app / 'Contents/Resources/Web/bamboo/app-updates.js'
    with script.open('a') as handle:
        handle.write('\n' + Path(__file__).with_suffix('.js').read_text())
    run('/usr/bin/codesign', '--force', '--sign', '-', '--preserve-metadata=entitlements', app)
    run('/usr/bin/codesign', '--verify', '--deep', '--strict', app)
    with ThreadingHTTPServer(('127.0.0.1', 49192), Progress) as server:
        Thread(target=server.serve_forever, daemon=True).start()
        previous = subprocess.Popen([app / 'Contents/MacOS/ZovLesa'])
        relaunched = None
        try:
            print(f'PASS official 1.1.32 build 38 with only UI automation injected; PID {previous.pid}', flush=True)
            deadline = time.monotonic() + 75
            seed = None
            while time.monotonic() < deadline:
                try:
                    event = events.get(timeout=0.5)
                except Empty:
                    assert previous.poll() is None, 'Old application exited before updater was triggered'
                    continue
                print(event, flush=True)
                assert event['stage'] != 'fail', event
                if event['stage'] == 'old-profile-saved':
                    seed = event['detail']
                if event['stage'] == 'install-click':
                    assert seed and event['detail']['current'] == '1.1.32', event
                    relaunched = wait_for_restart(app, previous, expected, seed)
                    return
            raise SystemExit('Old app did not offer to install the public update')
        finally:
            if previous.poll() is None:
                previous.terminate()
            if relaunched is not None:
                try:
                    os.kill(relaunched, signal.SIGTERM)
                except ProcessLookupError:
                    pass
            server.shutdown()


if __name__ == '__main__':
    main()
