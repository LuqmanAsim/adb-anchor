import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {
  startTestServer,
  apiJson,
  waitFor,
} from './helpers.mjs';

test('update check compares GitHub latest release and populates snapshot.update', async (t) => {
  let calls = 0;
  const mock = http.createServer((req, res) => {
    calls++;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      tag_name: 'v2.0.1',
      html_url: 'https://github.com/LuqmanAsim/adb-anchor/releases/tag/v2.0.1',
      draft: false,
      prerelease: false,
    }));
  });
  await new Promise((resolve) => mock.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => mock.close(resolve)));
  const url = `http://127.0.0.1:${mock.address().port}/releases/latest`;

  const server = await startTestServer({
    extraEnv: {
      ADB_ANCHOR_UPDATE_CHECK: '1',
      ADB_ANCHOR_RELEASES_URL: url,
    },
  });
  t.after(() => server.cleanup());

  const snap = await waitFor(async () => {
    const res = await apiJson(server.baseUrl, '/api/snapshot');
    const update = res.body?.update;
    return update?.checkedAt ? res.body : null;
  }, { label: 'update check result' });

  assert.equal(snap.version, '2.0.0');
  assert.equal(snap.update.enabled, true);
  assert.equal(snap.update.available, true);
  assert.equal(snap.update.latest, '2.0.1');
  assert.equal(snap.update.url, 'https://github.com/LuqmanAsim/adb-anchor/releases/tag/v2.0.1');
  assert.equal(snap.update.error, '');
  assert.equal(calls, 1);
});

test('update check is disabled by ADB_ANCHOR_UPDATE_CHECK=0', async (t) => {
  const server = await startTestServer();
  t.after(() => server.cleanup());
  const res = await apiJson(server.baseUrl, '/api/snapshot');
  assert.equal(res.body.update.enabled, false);
  assert.equal(res.body.update.available, false);
  assert.equal(res.body.update.checkedAt, null);
});

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { postAction, startTestServer as startServer } from './helpers.mjs';

function makeUpdateZip(version) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adbanchor-zip-'));
  const app = path.join(dir, 'ADB Anchor.app');
  fs.mkdirSync(path.join(app, 'Contents'), { recursive: true });
  fs.writeFileSync(path.join(app, 'Contents', 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>local.adbanchor.app</string>
<key>CFBundleShortVersionString</key><string>${version}</string>
<key>CFBundleVersion</key><string>1</string>
<key>CFBundleExecutable</key><string>adb-anchor</string>
</dict></plist>`);
  const zip = path.join(dir, 'ADB-Anchor-macOS.zip');
  execFileSync('/usr/bin/ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', app, zip]);
  return { zip, bytes: fs.readFileSync(zip), cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test('update download verifies checksum and dry-run install checks bundle', async (t) => {
  const fixture = makeUpdateZip('9.9.9');
  t.after(fixture.cleanup);
  const sha = crypto.createHash('sha256').update(fixture.bytes).digest('hex');
  let base = '';
  const mock = http.createServer((req, res) => {
    if (req.url === '/download/ADB-Anchor-macOS.zip') {
      res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': String(fixture.bytes.length) });
      res.end(fixture.bytes);
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      tag_name: 'v9.9.9',
      html_url: 'https://github.com/LuqmanAsim/adb-anchor/releases/tag/v9.9.9',
      draft: false,
      prerelease: false,
      assets: [{
        name: 'ADB-Anchor-macOS.zip',
        size: fixture.bytes.length,
        digest: `sha256:${sha}`,
        browser_download_url: `${base}/download/ADB-Anchor-macOS.zip`,
      }],
    }));
  });
  await new Promise((resolve) => mock.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => mock.close(resolve)));
  base = `http://127.0.0.1:${mock.address().port}`;
  const server = await startServer({
    extraEnv: { ADB_ANCHOR_UPDATE_CHECK: '1', ADB_ANCHOR_RELEASES_URL: `${base}/release` },
  });
  t.after(() => server.cleanup());
  await waitFor(async () => (await apiJson(server.baseUrl, '/api/snapshot')).body.update?.asset?.url, { label: 'update asset' });

  const dl = await postAction(server, { type: 'update-download' });
  assert.equal(dl.body.ok, true, JSON.stringify(dl.body));
  assert.equal(dl.body.state, 'ready');
  assert.equal(dl.body.verified, true);
  assert.ok(fs.existsSync(dl.body.path));
  const snap = (await apiJson(server.baseUrl, '/api/snapshot')).body;
  assert.equal(snap.update.download.state, 'ready');
  assert.equal(snap.update.download.pct, 100);

  const dry = await postAction(server, { type: 'update-install', dryRun: true });
  assert.equal(dry.body.ok, true, JSON.stringify(dry.body));
  assert.equal(dry.body.version, '9.9.9');
  assert.equal(dry.body.dryRun, true);
});

test('update download rejects a checksum mismatch and removes the partial file', async (t) => {
  const fixture = makeUpdateZip('9.9.9');
  t.after(fixture.cleanup);
  let base = '';
  const mock = http.createServer((req, res) => {
    if (req.url === '/download/ADB-Anchor-macOS.zip') {
      res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': String(fixture.bytes.length) });
      res.end(fixture.bytes);
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      tag_name: 'v9.9.9',
      html_url: 'https://github.com/LuqmanAsim/adb-anchor/releases/tag/v9.9.9',
      draft: false,
      prerelease: false,
      assets: [{
        name: 'ADB-Anchor-macOS.zip',
        size: fixture.bytes.length,
        digest: `sha256:${'0'.repeat(64)}`,
        browser_download_url: `${base}/download/ADB-Anchor-macOS.zip`,
      }],
    }));
  });
  await new Promise((resolve) => mock.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => mock.close(resolve)));
  base = `http://127.0.0.1:${mock.address().port}`;
  const server = await startServer({
    extraEnv: { ADB_ANCHOR_UPDATE_CHECK: '1', ADB_ANCHOR_RELEASES_URL: `${base}/release` },
  });
  t.after(() => server.cleanup());
  await waitFor(async () => (await apiJson(server.baseUrl, '/api/snapshot')).body.update?.asset?.url, { label: 'update asset' });
  const dl = await postAction(server, { type: 'update-download' });
  assert.equal(dl.body.ok, false);
  assert.match(dl.body.error, /checksum/i);
  const snap = (await apiJson(server.baseUrl, '/api/snapshot')).body;
  assert.equal(snap.update.download.state, 'error');
  assert.equal(snap.update.download.path, '');
});
