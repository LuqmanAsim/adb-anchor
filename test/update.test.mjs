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
      tag_name: 'v1.0.1',
      html_url: 'https://github.com/LuqmanAsim/adb-anchor/releases/tag/v1.0.1',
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

  assert.equal(snap.version, '1.0.0');
  assert.equal(snap.update.enabled, true);
  assert.equal(snap.update.available, true);
  assert.equal(snap.update.latest, '1.0.1');
  assert.equal(snap.update.url, 'https://github.com/LuqmanAsim/adb-anchor/releases/tag/v1.0.1');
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
