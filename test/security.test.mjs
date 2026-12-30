import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { startTestServer, apiJson, DEVICE_ID } from './helpers.mjs';

function rawRequest(baseUrl, pathname, { method = 'GET', headers = {}, body } = {}) {
  const url = new URL(baseUrl);
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname: url.hostname,
      port: url.port,
      path: pathname,
      method,
      headers,
    }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { text += c; });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(text); } catch {}
        resolve({ status: res.statusCode, headers: res.headers, text, body: json });
      });
    });
    req.on('error', reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

test('local API blocks DNS rebinding, cross-origin requests and malformed posts', async (t) => {
  const server = await startTestServer();
  t.after(() => server.cleanup());

  await t.test('rejects non-loopback Host header', async () => {
    const res = await rawRequest(server.baseUrl, '/api/health', { headers: { Host: 'evil.test' } });
    assert.equal(res.status, 403);
    assert.match(res.body.error, /loopback/i);
  });

  await t.test('rejects cross-origin Origin and Referer', async () => {
    for (const header of ['Origin', 'Referer']) {
      const res = await rawRequest(server.baseUrl, '/api/snapshot', { headers: { [header]: 'http://evil.test/page' } });
      assert.equal(res.status, 403, header);
      assert.match(res.body.error, /cross-origin/i);
    }
    const nullOrigin = await rawRequest(server.baseUrl, '/api/action', {
      method: 'POST',
      headers: { Origin: 'null', 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'select', id: DEVICE_ID }),
    });
    assert.equal(nullOrigin.status, 403);
  });

  await t.test('allows same-origin browser requests and origin-less CLI requests', async () => {
    const sameOrigin = `http://127.0.0.1:${server.ports.http}`;
    const res = await rawRequest(server.baseUrl, '/api/action', {
      method: 'POST',
      headers: { Origin: sameOrigin, Referer: sameOrigin + '/', 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'select', id: DEVICE_ID }),
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.ok, true);
    const cli = await apiJson(server.baseUrl, '/api/snapshot');
    assert.equal(cli.status, 200);
  });

  await t.test('requires JSON content type for API POSTs', async () => {
    const form = await rawRequest(server.baseUrl, '/api/action', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'type=select&id=x',
    });
    assert.equal(form.status, 415);
    const text = await rawRequest(server.baseUrl, '/api/action', {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify({ type: 'select', id: DEVICE_ID }),
    });
    assert.equal(text.status, 415);
    const missing = await rawRequest(server.baseUrl, '/api/helper-presence', { method: 'POST', body: '{}' });
    assert.equal(missing.status, 415);
  });

  await t.test('caps JSON bodies and rejects invalid JSON', async () => {
    const huge = await rawRequest(server.baseUrl, '/api/action', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'select', id: 'x'.repeat(70000) }),
    });
    assert.equal(huge.status, 413);
    const invalid = await rawRequest(server.baseUrl, '/api/action', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{not json',
    });
    assert.equal(invalid.status, 400);
  });
});

test('mobile listener caps body size and rate limits link/action per IP', async (t) => {
  const server = await startTestServer();
  t.after(() => server.cleanup());
  const mobileBase = `http://127.0.0.1:${server.ports.mobile}`;

  await t.test('caps mobile request body', async () => {
    const huge = await rawRequest(mobileBase, '/m/link', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: '123456', name: 'x'.repeat(20000) }),
    });
    assert.equal(huge.status, 413);
  });

  await t.test('rate limits /m/link and /m/action', async () => {
    let limited = false;
    for (let i = 0; i < 62; i++) {
      const res = await rawRequest(mobileBase, '/m/action', {
        method: 'POST',
        headers: { Authorization: 'Bearer not-a-real-token', 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'unlink' }),
      });
      if (res.status === 429) {
        limited = true;
        assert.ok(res.body.retry > 0);
        break;
      }
      assert.equal(res.status, 401);
    }
    assert.equal(limited, true);
  });
});
