import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, apiJson } from './helpers.mjs';

async function readSse(url, headers, until, timeoutMs = 4000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers, signal: controller.signal });
    let text = '';
    if (res.body) {
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          text += decoder.decode(value, { stream: true });
          if (until(text)) break;
        }
      } catch (e) {
        if (!until(text)) throw e;
      } finally {
        try { await reader.cancel(); } catch {}
      }
    }
    return { status: res.status, headers: res.headers, text };
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

test('phone push channel requires a linked token and sends hello', async (t) => {
  const server = await startTestServer();
  t.after(() => server.cleanup());
  const mobileBase = `http://127.0.0.1:${server.ports.mobile}`;

  await t.test('rejects /m/events without a valid token', async () => {
    const bare = await fetch(`${mobileBase}/m/events`);
    assert.equal(bare.status, 401);
    const bogus = await fetch(`${mobileBase}/m/events?token=not-a-real-token`);
    assert.equal(bogus.status, 401);
  });

  const snap = await apiJson(server.baseUrl, '/api/snapshot');
  const code = snap.body.mobile.code;
  assert.match(code, /^\d{6}$/);

  const linked = await apiJson(mobileBase, '/m/link', {
    method: 'POST',
    body: { code, name: 'Test Phone' },
  });
  assert.equal(linked.status, 200);
  assert.equal(linked.body.ok, true);
  const token = linked.body.token;
  assert.ok(token);

  await t.test('sends hello over SSE with a bearer token', async () => {
    const res = await readSse(
      `${mobileBase}/m/events`,
      { Authorization: `Bearer ${token}` },
      (text) => text.includes('event: hello'),
    );
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') || '', /text\/event-stream/);
    assert.match(res.text, /event: hello\ndata: \{/);
    const dataLine = res.text.split('\n').find((line) => line.startsWith('data: '));
    const hello = JSON.parse(dataLine.slice(6));
    assert.equal(hello.ok, true);
    assert.equal(hello.mac.port, server.ports.mobile);
    assert.ok(hello.serverTime > 0);
  });

  await t.test('also accepts the token in the query string', async () => {
    const res = await readSse(
      `${mobileBase}/m/events?token=${encodeURIComponent(token)}`,
      {},
      (text) => text.includes('event: hello'),
    );
    assert.equal(res.status, 200);
    assert.match(res.text, /event: hello/);
  });

  await t.test('revokes the stream when the phone unlinks', async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    try {
      const res = await fetch(`${mobileBase}/m/events`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: controller.signal,
      });
      assert.equal(res.status, 200);
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let text = '';
      while (!text.includes('event: hello')) {
        const { value, done } = await reader.read();
        if (done) break;
        text += decoder.decode(value, { stream: true });
      }
      assert.match(text, /event: hello/);
      const unlink = await apiJson(mobileBase, '/m/action', {
        method: 'POST',
        body: { type: 'unlink' },
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(unlink.status, 200);
      while (!text.includes('event: link-revoked')) {
        const { value, done } = await reader.read();
        if (done) break;
        text += decoder.decode(value, { stream: true });
      }
      assert.match(text, /event: link-revoked/);
      try { await reader.cancel(); } catch {}
    } finally {
      clearTimeout(timer);
      controller.abort();
    }
  });
});
