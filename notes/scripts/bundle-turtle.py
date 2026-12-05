"""Rebuild the checked-in offline turtle page from the pinned Skulpt npm archive.

    python3 notes/scripts/bundle-turtle.py [--archive /path/to/skulpt-1.2.0.tgz] [--check]
"""
import argparse
import base64
import hashlib
import io
import re
import tarfile
import urllib.request
from pathlib import Path

TARBALL = 'https://registry.npmjs.org/skulpt/-/skulpt-1.2.0.tgz'
CHECKSUM = '71a2ea106ff15f3b883dabd1baa77a4cb495debf12893bbcfbe2eab835570140'
SCRIPTS = Path(__file__).resolve().parent
DEST = SCRIPTS.parent / 'python' / 'turtle'
STYLE = """*{box-sizing:border-box}html{color-scheme:light dark}body{margin:0;padding:6px;font:14px/1.45 system-ui,sans-serif}
#status{margin:0 0 6px;overflow-wrap:anywhere}#canvas{position:relative;width:min(100%,500px);background:white;overflow:hidden}
#canvas:focus-visible{outline:2px solid #5273c7;outline-offset:1px}#output{white-space:pre-wrap;overflow-wrap:anywhere;margin:4px 0 0}"""


def csp_hash(text):
    digest = hashlib.sha256(text.encode()).digest()
    return "'sha256-" + base64.b64encode(digest).decode() + "'"


def build(archive):
    if hashlib.sha256(archive).hexdigest() != CHECKSUM:
        raise ValueError('Skulpt archive checksum mismatch')
    with tarfile.open(fileobj=io.BytesIO(archive),mode='r:gz') as package:
        members = ['package/dist/skulpt.min.js', 'package/dist/skulpt-stdlib.js', 'package/LICENSE']
        core, stdlib, license_text = [package.extractfile(name).read().decode() for name in members]
    core = re.sub(r'\n//# sourceMappingURL=skulpt\.min\.js\.map\s*\Z', '\n', core)
    scripts = [core, stdlib, (SCRIPTS/'turtle-frame.js').read_text(encoding='utf-8')]
    if any('</script' in text.lower() for text in scripts) or '-->' in license_text:
        raise ValueError('Cannot embed raw upstream source safely')
    csp = "; ".join(["default-src 'none'", "script-src 'unsafe-eval' " + " ".join(map(csp_hash,scripts)),
                    "style-src " + csp_hash(STYLE), "connect-src 'none'", "img-src data: blob:",
                    "worker-src 'none'", "frame-src 'none'", "object-src 'none'",
                    "form-action 'none'", "base-uri 'none'"])
    page = f'''<!doctype html>
<html lang="ru"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="{csp}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Графика turtle</title><style>{STYLE}</style></head>
<body><p id="status" role="status">Ожидание программы…</p>
<div id="canvas" tabindex="0" role="region" aria-label="Полотно turtle"></div>
<pre id="output" aria-label="Вывод программы"></pre>
<!-- Skulpt 1.2.0, https://github.com/skulpt/skulpt
{license_text}
-->
'''
    return {'frame.html': page + ''.join('<script>' + s + '</script>\n' for s in scripts) + '</body></html>\n',
            'LICENSE-Skulpt.txt':license_text}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--archive', type=Path)
    parser.add_argument('--check', action='store_true')
    args = parser.parse_args()
    if args.archive:
        archive = args.archive.read_bytes()
    else:
        with urllib.request.urlopen(TARBALL,timeout=60) as response:
            archive = response.read()
    files = build(archive)
    if not args.check:
        DEST.mkdir(parents=True,exist_ok=True)
    for name,value in files.items():
        path = DEST/name
        expected = value.encode()
        if args.check:
            if not path.exists() or path.read_bytes() != expected:
                raise SystemExit('Rebuild required for ' + str(path))
        else:
            path.write_bytes(expected)


if __name__ == '__main__':
    main()
