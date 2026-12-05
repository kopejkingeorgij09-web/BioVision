"""Copy the pinned CPython assets and verified scientific wheels for offline use."""
import hashlib
import json
import os
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import NamedTemporaryFile

source, cache, output = (Path(arg) for arg in sys.argv[1:])
manifest = json.loads((Path(__file__).resolve().parents[1] / 'python' / 'packages.json').read_text())
base = 'https://cdn.jsdelivr.net/pyodide/v' + manifest['version'] + '/full/'
cache = cache / ('python-' + manifest['version'])
cache.mkdir(parents=True, exist_ok=True)
output.mkdir(parents=True, exist_ok=True)


def verified(path, digest):
    if not path.is_file():
        return False
    with path.open('rb') as stream:
        checksum = hashlib.sha256()
        for block in iter(lambda: stream.read(1024 * 1024), b''):
            checksum.update(block)
    return checksum.hexdigest() == digest


def wheel(entry):
    name, record = entry
    filename, digest = record['file'], record['sha256']
    dest = cache / filename
    if not verified(dest, digest):
        url = manifest['additional'].get(name, {}).get('url', base + filename)
        with NamedTemporaryFile(dir=cache, delete=False) as temp:
            pending = Path(temp.name)
        try:
            subprocess.run(['curl', '--fail', '--location', '--silent', '--show-error',
                            '--retry', '3', url, '-o', str(pending)], check=True)
            if not verified(pending, digest):
                raise ValueError('Invalid SHA256 for ' + filename)
            os.replace(pending, dest)
        finally:
            pending.unlink(missing_ok=True)
    shutil.copyfile(dest, output / filename)


for filename, digest in manifest['core'].items():
    if not verified(source / filename, digest):
        raise ValueError('Invalid Pyodide distribution: ' + filename)
    shutil.copyfile(source / filename, output / filename)
with ThreadPoolExecutor(max_workers=6) as pool:
    list(pool.map(wheel, manifest['packages'].items()))
