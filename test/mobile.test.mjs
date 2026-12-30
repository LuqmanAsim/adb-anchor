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

test('linked phones get names and can be unlinked one at a time', async (t) => {
  const server = await startTestServer();
  t.after(() => server.cleanup());
  const mobileBase = `http://127.0.0.1:${server.ports.mobile}`;

  const snap = await apiJson(server.baseUrl, '/api/snapshot');
  const code = snap.body.mobile.code;
  assert.deepEqual(snap.body.mobile.links, []);

  const first = await apiJson(mobileBase, '/m/link', {
    method: 'POST',
    body: { code, deviceName: 'Pixel 9' },
  });
  assert.equal(first.status, 200);
  const second = await apiJson(mobileBase, '/m/link', {
    method: 'POST',
    body: { code, name: 'Galaxy S25' },
  });
  assert.equal(second.status, 200);

  await t.test('snapshot lists each link with its name and id', async () => {
    const live = await apiJson(server.baseUrl, '/api/snapshot');
    const links = live.body.mobile.links;
    assert.equal(links.length, 2);
    assert.equal(live.body.mobile.linked, 2);
    assert.deepEqual(links.map((l) => l.name).sort(), ['Galaxy S25', 'Pixel 9']);
    for (const link of links) {
      assert.match(link.id, /^[0-9a-f]{16}$/);
      assert.ok(link.createdAt > 0);
    }
  });

  await t.test('unlinking one phone leaves the other link working', async () => {
    const before = await apiJson(server.baseUrl, '/api/snapshot');
    const pixel = before.body.mobile.links.find((l) => l.name === 'Pixel 9');
    assert.ok(pixel);

    const unlink = await apiJson(server.baseUrl, '/api/action', {
      method: 'POST',
      body: { type: 'mobile-unlink-one', id: pixel.id },
    });
    assert.equal(unlink.status, 200);
    assert.equal(unlink.body.ok, true);
    assert.match(unlink.body.message, /Pixel 9/);

    const after = await apiJson(server.baseUrl, '/api/snapshot');
    assert.equal(after.body.mobile.linked, 1);
    assert.equal(after.body.mobile.links.length, 1);
    assert.equal(after.body.mobile.links[0].name, 'Galaxy S25');

    const revoked = await apiJson(mobileBase, '/m/state', {
      headers: { Authorization: `Bearer ${first.body.token}` },
    });
    assert.equal(revoked.status, 401);
    const stillLinked = await apiJson(mobileBase, '/m/state', {
      headers: { Authorization: `Bearer ${second.body.token}` },
    });
    assert.equal(stillLinked.status, 200);
    assert.equal(stillLinked.body.ok, true);
  });

  await t.test('unlink-one rejects an unknown id without touching links', async () => {
    const res = await apiJson(server.baseUrl, '/api/action', {
      method: 'POST',
      body: { type: 'mobile-unlink-one', id: 'does-not-exist' },
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.ok, false);
    const live = await apiJson(server.baseUrl, '/api/snapshot');
    assert.equal(live.body.mobile.links.length, 1);
  });
});
