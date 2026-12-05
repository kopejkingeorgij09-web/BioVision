import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { updatePackage } from '../js/update.js';

const asset = { sha256: 'a'.repeat(64), signature: Buffer.alloc(64).toString('base64') };
const feed = { version: '1.1.2', code: 19, assets: { macos: asset, studentAndroid: asset, studentWindows: asset } };

test('native updates choose packages for the installed platform and edition', () => {
  const root = 'https://github.com/kopejkingeorgij09-web/BioVision/releases/download/polya-v1.1.2/';
  assert.equal(updatePackage(feed, 'macos', 15).url, root + 'Polya-macOS-1.1.2.zip');
  assert.equal(updatePackage(feed, 'studentAndroid', 18).url, root + 'Polya-Sasha-Android-1.1.2-19.apk');
  assert.equal(updatePackage(feed, 'studentWindows', 18).url, root + 'Polya-Student-Windows-x64-1.1.2.exe');
  assert.equal(updatePackage(feed, 'android', 18), null);
  assert.equal(updatePackage(feed, 'macos', 19), null);
});

test('native update metadata rejects invalid paths, versions and signatures', () => {
  assert.throws(() => updatePackage({ ...feed, version: '1.1.2/redirect' }, 'macos', 15));
  assert.throws(() => updatePackage({ ...feed, code: '19' }, 'macos', 15));
  assert.throws(() => updatePackage({ ...feed, assets: { macos: { ...asset, signature: 'invalid' } } }, 'macos', 15));
});
