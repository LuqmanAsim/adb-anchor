import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startTestServer, apiJson, postAction, DEVICE_ID } from './helpers.mjs';
import { pushClipboardEntry, normalizeClipboardEntry, CLIPBOARD_MAX, sanitizeUploadName, normalizePhotoPath, findOtpCode } from '../lib/core.mjs';

async function readSse(url, headers, until, timeoutMs = 5000) {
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

test('clipboard ring keeps the newest 20 clips, newest first', () => {
  let ring = [];
  for (let i = 1; i <= 26; i++) {
    ring = pushClipboardEntry(ring, { id: `c${i}`, kind: 'text', source: i % 2 ? 'mac' : 'phone', text: `text ${i}`, at: 1000 + i });
  }
  assert.equal(ring.length, CLIPBOARD_MAX);
  assert.equal(ring[0].id, 'c26');
  assert.equal(ring[19].id, 'c7');
  assert.ok(!ring.some((c) => c.id === 'c6'));
  // Re-adding an existing clip moves it to the front without duplicating.
  const again = pushClipboardEntry(ring, { id: 'c10', kind: 'text', source: 'mac', text: 'text 10', at: 2000 });
  assert.equal(again.length, 20);
  assert.equal(again[0].id, 'c10');
  assert.equal(again.filter((c) => c.id === 'c10').length, 1);
  // Invalid entries are ignored.
  assert.equal(normalizeClipboardEntry({ id: '', text: 'x', at: 1 }), null);
  assert.equal(normalizeClipboardEntry({ id: 'a', kind: 'image', file: '../secret.png', at: 1 }).file, 'secret.png');
  assert.equal(normalizeClipboardEntry({ id: 'a', kind: 'image', file: '', at: 1 }), null);
  assert.equal(pushClipboardEntry(ring, { id: '', text: 'x', at: 1 }).length, 20);
});

test('send files Mac to phone streams to Downloads with sanitized names', async (t) => {
  assert.equal(sanitizeUploadName('../../etc/passwd'), 'passwd');
  assert.equal(sanitizeUploadName('my report?.txt'), 'my report_.txt');
  assert.equal(sanitizeUploadName('..'), 'file');
  assert.equal(sanitizeUploadName(''), 'file');

  const server = await startTestServer();
  t.after(() => server.cleanup());

  const upload = async (name, body = 'hello file') => {
    const res = await fetch(`${server.baseUrl}/api/upload-file?name=${encodeURIComponent(name)}&entityId=${encodeURIComponent(DEVICE_ID)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body,
    });
    return { status: res.status, body: await res.json() };
  };

  const first = await upload('my report?.txt');
  assert.equal(first.status, 200);
  assert.equal(first.body.ok, true);
  assert.equal(first.body.name, 'my report_.txt');
  assert.equal(first.body.remote, '/sdcard/Download/my report_.txt');
  assert.equal(first.body.bytes, 10);
  const calls = server.calls();
  assert.match(calls, /-s fake-serial push .+\/sdcard\/Download\/my report_\.txt/);
  const snap = await apiJson(server.baseUrl, '/api/snapshot');
  assert.equal(snap.body.fileTransfer.state, 'done');
  assert.equal(snap.body.fileTransfer.name, 'my report_.txt');
  assert.equal(fs.existsSync(path.join(server.dataDir, 'uploads')) ? fs.readdirSync(path.join(server.dataDir, 'uploads')).length : 0, 0);

  const traversal = await upload('../../etc/passwd');
  assert.equal(traversal.status, 200);
  assert.equal(traversal.body.ok, true);
  assert.equal(traversal.body.name, 'passwd');
  assert.equal(traversal.body.remote, '/sdcard/Download/passwd');

  const withoutEntity = await fetch(`${server.baseUrl}/api/upload-file?name=note.txt`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: 'note',
  });
  const defaulted = await withoutEntity.json();
  assert.equal(defaulted.ok, true);
  assert.equal(defaulted.remote, '/sdcard/Download/note.txt');

  server.sentinel('push-fail', 'push failed');
  const failed = await upload('broken.bin');
  server.clearSentinel('push-fail');
  assert.equal(failed.status, 200);
  assert.equal(failed.body.ok, false);
  assert.match(failed.body.error, /broken\.bin/);
  const after = await apiJson(server.baseUrl, '/api/snapshot');
  assert.equal(after.body.fileTransfer.state, 'error');
});

test('replying to a phone notification travels over SSE and reports failures', async (t) => {
  const server = await startTestServer();
  t.after(() => server.cleanup());
  await postAction(server, { type: 'settings-set', settings: { notify: true } });
  await apiJson(server.baseUrl, '/api/helper-presence', { method: 'POST', body: {} });
  const mobileBase = `http://127.0.0.1:${server.ports.mobile}`;
  const code = (await apiJson(server.baseUrl, '/api/snapshot')).body.mobile.code;
  const linked = await apiJson(mobileBase, '/m/link', { method: 'POST', body: { code, name: 'Test Phone' } });
  const token = linked.body.token;
  const headers = { Authorization: `Bearer ${token}` };
  const act = (body) => apiJson(mobileBase, '/m/action', { method: 'POST', body, headers });

  const controller = new AbortController();
  const evRes = await fetch(`${mobileBase}/m/events`, { headers, signal: controller.signal });
  const reader = evRes.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  const readUntil = async (marker) => {
    while (!buf.includes(marker)) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
    }
    return buf;
  };
  t.after(() => { try { controller.abort(); } catch {} });
  await readUntil('event: hello');

  await act({
    type: 'notify-post', key: 'chat-1', package: 'com.example.chat', appLabel: 'Chat',
    title: 'Alice', text: 'Are you coming?', hasReply: true, replyIndex: 1, replyLabel: 'Reply',
    conversation: 'Alice', isReply: false,
  });
  let snap = await apiJson(server.baseUrl, '/api/snapshot');
  let alert = snap.body.notifications[snap.body.notifications.length - 1];
  assert.equal(alert.kind, 'phone-notification');
  assert.equal(alert.hasReply, true);
  assert.equal(alert.replyIndex, 1);
  assert.equal(alert.replyLabel, 'Reply');
  assert.equal(alert.conversation, 'Alice');
  assert.ok(alert.actions.includes('reply'));
  const stored = snap.body.mobilePhoneNotifications.find((n) => n.key === 'chat-1');
  assert.equal(stored.replyIndex, 1);
  assert.equal(stored.replyLabel, 'Reply');
  assert.equal(stored.conversation, 'Alice');

  const queued = await postAction(server, { type: 'notify-reply', key: 'chat-1', index: 1, text: 'On my way!' });
  assert.equal(queued.body.ok, true);
  assert.equal(queued.body.queued, true);
  assert.match(queued.body.requestId, /^reply-/);
  await readUntil('event: reply-request');
  const replyLine = buf.split('\n').filter((l) => l.startsWith('data: ')).map((l) => JSON.parse(l.slice(6))).find((d) => d.requestId === queued.body.requestId);
  assert.ok(replyLine);
  assert.equal(replyLine.key, 'chat-1');
  assert.equal(replyLine.index, 1);
  assert.equal(replyLine.text, 'On my way!');

  const settled = await act({ type: 'notify-reply-result', requestId: queued.body.requestId, ok: true });
  assert.equal(settled.body.ok, true);
  assert.equal(settled.body.applied, true);
  snap = await apiJson(server.baseUrl, '/api/snapshot');
  assert.ok(snap.body.logs.some((l) => /Replied to Chat from the Mac/.test(l.text)));

  // A stale/unknown result is ignored.
  const stale = await act({ type: 'notify-reply-result', requestId: 'reply-does-not-exist', ok: false });
  assert.equal(stale.body.ignored, true);

  // A failed reply becomes a failure banner for the helper.
  const second = await postAction(server, { type: 'notify-reply', key: 'chat-1', index: 1, text: 'Hello?' });
  assert.equal(second.body.ok, true);
  const failed = await act({ type: 'notify-reply-result', requestId: second.body.requestId, ok: false, error: 'The conversation is gone.' });
  assert.equal(failed.body.ok, true);
  snap = await apiJson(server.baseUrl, '/api/snapshot');
  const failure = snap.body.notifications[snap.body.notifications.length - 1];
  assert.equal(failure.kind, 'phone-reply-failed');
  assert.equal(failure.title, 'Couldn’t reply to Chat');
  assert.equal(failure.body, 'The conversation is gone.');

  const rejected = await postAction(server, { type: 'notify-reply', key: 'chat-1', index: 1, text: '   ' });
  assert.equal(rejected.body.ok, false);
});

test('phone notifications become Mac alerts with Copy code and muted app suppression', async (t) => {
  assert.equal(findOtpCode('Your code is 482913', 'Bank'), '482913');
  assert.equal(findOtpCode('no digits here', 'Code 654321'), '654321');
  assert.equal(findOtpCode('number 123456789'), '');
  assert.equal(findOtpCode('only 123'), '');
  assert.equal(findOtpCode('PIN 1234'), '1234');

  const server = await startTestServer();
  t.after(() => server.cleanup());
  await postAction(server, { type: 'settings-set', settings: { notify: true } });
  await apiJson(server.baseUrl, '/api/helper-presence', { method: 'POST', body: {} });

  const mobileBase = `http://127.0.0.1:${server.ports.mobile}`;
  const code = (await apiJson(server.baseUrl, '/api/snapshot')).body.mobile.code;
  const linked = await apiJson(mobileBase, '/m/link', { method: 'POST', body: { code, name: 'Test Phone' } });
  const headers = { Authorization: `Bearer ${linked.body.token}` };
  const act = (body) => apiJson(mobileBase, '/m/action', { method: 'POST', body, headers });

  const otp = await act({
    type: 'notify-post', key: 'otp-1', package: 'com.example.bank', appLabel: 'Bank',
    title: 'Verification code', text: 'Your code is 482913 — do not share it.', hasReply: false,
  });
  assert.equal(otp.body.ok, true);
  let snap = await apiJson(server.baseUrl, '/api/snapshot');
  let alert = snap.body.notifications[snap.body.notifications.length - 1];
  assert.equal(alert.kind, 'phone-notification');
  assert.equal(alert.title, 'Verification code');
  assert.equal(alert.body, 'Your code is 482913 — do not share it.');
  assert.equal(alert.appLabel, 'Bank');
  assert.equal(alert.package, 'com.example.bank');
  assert.equal(alert.notificationKey, 'otp-1');
  assert.equal(alert.code, '482913');
  assert.equal(alert.actions.includes('copy-code'), true);
  assert.ok(!alert.muted);

  await act({ type: 'notify-post', key: 'plain-1', package: 'com.example.chat', appLabel: 'Chat', title: 'Bob', text: 'See you at 5', hasReply: true });
  snap = await apiJson(server.baseUrl, '/api/snapshot');
  alert = snap.body.notifications[snap.body.notifications.length - 1];
  assert.equal(alert.kind, 'phone-notification');
  assert.equal(alert.appLabel, 'Chat');
  assert.ok(!alert.actions.includes('copy-code'));

  const mutedSet = await postAction(server, { type: 'settings-set', settings: { mutedApps: ['com.example.chat'] } });
  assert.equal(mutedSet.body.ok, true);
  assert.deepEqual(mutedSet.body.settings.mutedApps, ['com.example.chat']);
  const countBefore = snap.body.notifications.length;
  await act({ type: 'notify-post', key: 'muted-1', package: 'com.example.chat', appLabel: 'Chat', title: 'Muted alert', text: 'Code 999999' });
  snap = await apiJson(server.baseUrl, '/api/snapshot');
  assert.ok(!snap.body.notifications.some((n) => n.notificationKey === 'muted-1'));
  assert.ok(snap.body.mobilePhoneNotifications.some((n) => n.key === 'muted-1'));
  // The ring still holds the muted notification without adding a banner alert.
  assert.ok(snap.body.notifications.length <= countBefore + 1);
});

test('phone notifications are forwarded into an in-memory ring and pushed over SSE', async (t) => {
  const server = await startTestServer();
  t.after(() => server.cleanup());
  const mobileBase = `http://127.0.0.1:${server.ports.mobile}`;
  const code = (await apiJson(server.baseUrl, '/api/snapshot')).body.mobile.code;
  const linked = await apiJson(mobileBase, '/m/link', { method: 'POST', body: { code, name: 'Test Phone' } });
  const token = linked.body.token;
  const headers = { Authorization: `Bearer ${token}` };
  const act = (body) => apiJson(mobileBase, '/m/action', { method: 'POST', body, headers });

  const stream = readSse(`${mobileBase}/m/events`, headers, (text) => text.includes('event: phone-notif'));
  await new Promise((r) => setTimeout(r, 150));
  const first = await act({
    type: 'notify-post', key: 'k1', package: 'com.example.chat', appLabel: 'Chat',
    title: 'Alice', text: 'Lunch?', when: 1700000000000, category: 'msg',
    ongoing: false, isClearable: true, hasReply: true,
  });
  assert.equal(first.body.ok, true);
  assert.equal(first.body.notification.package, 'com.example.chat');
  assert.equal(first.body.notification.appLabel, 'Chat');
  assert.equal(first.body.notification.hasReply, true);
  const sse = await stream;
  assert.match(sse.text, /event: phone-notif\ndata: \{/);

  let snap = await apiJson(server.baseUrl, '/api/snapshot');
  assert.equal(snap.body.mobilePhoneNotifications.length, 1);
  assert.equal(snap.body.mobilePhoneNotifications[0].title, 'Alice');
  assert.equal(snap.body.mobilePhoneNotifications[0].when, 1700000000000);

  // Same key updates in place rather than duplicating.
  const updated = await act({ type: 'notify-post', key: 'k1', package: 'com.example.chat', appLabel: 'Chat', title: 'Alice', text: 'Lunch at 1?' });
  assert.equal(updated.body.notification.id > first.body.notification.id, true);
  snap = await apiJson(server.baseUrl, '/api/snapshot');
  assert.equal(snap.body.mobilePhoneNotifications.length, 1);
  assert.equal(snap.body.mobilePhoneNotifications[0].text, 'Lunch at 1?');

  await act({ type: 'notify-post', key: 'k2', package: 'org.test.mail', appLabel: 'Mail', title: 'Inbox', text: '2 new' });
  snap = await apiJson(server.baseUrl, '/api/snapshot');
  assert.deepEqual(snap.body.mobilePhoneNotifications.map((n) => n.key), ['k2', 'k1']);

  const removed = await act({ type: 'notify-remove', key: 'k1' });
  assert.equal(removed.body.ok, true);
  assert.equal(removed.body.removed, true);
  snap = await apiJson(server.baseUrl, '/api/snapshot');
  assert.deepEqual(snap.body.mobilePhoneNotifications.map((n) => n.key), ['k2']);

  const own = await act({ type: 'notify-post', key: 'k3', package: 'local.adbanchor.mobile', title: 'Self', text: 'ignore me' });
  assert.equal(own.body.ok, true);
  assert.equal(own.body.skipped, true);
  const blank = await act({ type: 'notify-post', key: 'k4', package: 'org.test.mail', title: '', text: '' });
  assert.equal(blank.body.skipped, true);
  snap = await apiJson(server.baseUrl, '/api/snapshot');
  assert.deepEqual(snap.body.mobilePhoneNotifications.map((n) => n.key), ['k2']);

  // Memory-only ring keeps the newest 50.
  for (let i = 1; i <= 51; i++) {
    const r = await act({ type: 'notify-post', key: `ring-${i}`, package: 'com.example.chat', appLabel: 'Chat', title: 'N', text: `message ${i}` });
    assert.equal(r.body.ok, true);
  }
  snap = await apiJson(server.baseUrl, '/api/snapshot');
  assert.equal(snap.body.mobilePhoneNotifications.length, 50);
  assert.equal(snap.body.mobilePhoneNotifications[0].key, 'ring-51');
  assert.equal(snap.body.mobilePhoneNotifications[49].key, 'ring-2');
});

test('phone photos list newest first, stream, save, and reject traversal', async (t) => {
  assert.equal(normalizePhotoPath('/sdcard/DCIM/Camera/IMG_1.jpg'), '/sdcard/DCIM/Camera/IMG_1.jpg');
  assert.equal(normalizePhotoPath('/sdcard/DCIM/Camera/../../etc/passwd.jpg'), null);
  assert.equal(normalizePhotoPath("/sdcard/DCIM/Camera/a'b.jpg"), null);
  assert.equal(normalizePhotoPath('/sdcard/Download/x.jpg'), null);
  assert.equal(normalizePhotoPath('/sdcard/DCIM/Camera/x.txt'), null);

  const server = await startTestServer();
  t.after(() => server.cleanup());

  const listed = await postAction(server, { type: 'list-photos', entityId: DEVICE_ID, limit: 10 });
  assert.equal(listed.body.ok, true);
  assert.equal(listed.body.count, 3);
  assert.deepEqual(listed.body.photos.map((p) => p.name), [
    'Screenshot_20261231-100000.png',
    'IMG_20261230_120000.jpg',
    'IMG_20261229_090000.jpg',
  ]);
  assert.equal(listed.body.photos[0].size, 800);
  assert.equal(listed.body.photos[0].mtime, 1798747200 * 1000);

  const limited = await postAction(server, { type: 'list-photos', entityId: DEVICE_ID, limit: 2 });
  assert.equal(limited.body.count, 2);

  const got = await postAction(server, { type: 'get-photo', entityId: DEVICE_ID, path: listed.body.photos[0].path });
  assert.equal(got.body.ok, true);
  assert.equal(got.body.size, 800);
  assert.match(got.body.url, /^\/api\/photo\?/);

  const stream = await fetch(`${server.baseUrl}/api/photo?entityId=${encodeURIComponent(DEVICE_ID)}&path=${encodeURIComponent(listed.body.photos[0].path)}`);
  assert.equal(stream.status, 200);
  assert.equal(stream.headers.get('content-type'), 'image/png');
  const png = Buffer.from(await stream.arrayBuffer());
  assert.match(png.toString('latin1'), /FAKEPNG/);

  const jpgStream = await fetch(`${server.baseUrl}/api/photo?entityId=${encodeURIComponent(DEVICE_ID)}&path=${encodeURIComponent(listed.body.photos[1].path)}`);
  assert.equal(jpgStream.status, 200);
  assert.equal(jpgStream.headers.get('content-type'), 'image/jpeg');
  const jpg = Buffer.from(await jpgStream.arrayBuffer());
  assert.match(jpg.toString('latin1'), /FAKEJPG/);

  for (const bad of [
    '/sdcard/DCIM/Camera/../../etc/passwd.jpg',
    "/sdcard/DCIM/Camera/a'b.jpg",
    '/sdcard/Download/x.jpg',
    '/sdcard/DCIM/Camera/x.txt',
    '/sdcard/DCIM/Camera/',
  ]) {
    const res = await postAction(server, { type: 'get-photo', entityId: DEVICE_ID, path: bad });
    assert.equal(res.body.ok, false, bad);
    const save = await postAction(server, { type: 'save-photo', entityId: DEVICE_ID, path: bad });
    assert.equal(save.body.ok, false, bad);
  }
  const badStream = await fetch(`${server.baseUrl}/api/photo?entityId=${encodeURIComponent(DEVICE_ID)}&path=${encodeURIComponent('/sdcard/DCIM/Camera/../../etc/passwd.jpg')}`);
  assert.equal(badStream.status, 400);

  const saved = await postAction(server, { type: 'save-photo', entityId: DEVICE_ID, path: '/sdcard/DCIM/Camera/IMG_20261230_120000.jpg' });
  assert.equal(saved.body.ok, true);
  const savedFile = path.join(server.home, 'Pictures', 'ADB Anchor', 'IMG_20261230_120000.jpg');
  assert.equal(fs.existsSync(savedFile), true);
  assert.equal(fs.readFileSync(savedFile, 'utf8'), 'FAKEMP4');
  const again = await postAction(server, { type: 'save-photo', entityId: DEVICE_ID, path: '/sdcard/DCIM/Camera/IMG_20261230_120000.jpg' });
  assert.equal(again.body.ok, true);
  assert.notEqual(again.body.path, savedFile);
  assert.equal(fs.existsSync(again.body.path), true);
});

test('image clipboard caps at 5 MB, prunes to 20 clips / 20 MB, and serves images', async (t) => {
  const server = await startTestServer();
  t.after(() => server.cleanup());
  await postAction(server, { type: 'settings-set', settings: { clipboardSync: true } });
  const clipsDir = path.join(server.dataDir, 'clips');
  fs.mkdirSync(clipsDir, { recursive: true });
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('fake-png-bytes')]);

  await t.test('rejects images bigger than 5 MB', async () => {
    const bigName = 'too-big.png';
    fs.writeFileSync(path.join(clipsDir, bigName), Buffer.alloc(5 * 1024 * 1024 + 1, 1));
    const res = await postAction(server, { type: 'clipboard-set', source: 'mac', kind: 'image', file: bigName, w: 10, h: 10 });
    assert.equal(res.body.ok, false);
    assert.match(res.body.error, /5 MB/);
    assert.equal(fs.existsSync(path.join(clipsDir, bigName)), false);
  });

  await t.test('stores a small image clip and serves it to the web and the phone', async () => {
    fs.writeFileSync(path.join(clipsDir, 'shot.png'), png);
    const res = await postAction(server, { type: 'clipboard-set', source: 'mac', kind: 'image', file: 'shot.png', w: 640, h: 480 });
    assert.equal(res.body.ok, true);
    assert.equal(res.body.clip.kind, 'image');
    assert.equal(res.body.clip.file, 'shot.png');
    assert.equal(res.body.clip.w, 640);
    const snap = await apiJson(server.baseUrl, '/api/snapshot');
    assert.equal(snap.body.clipboard.current.kind, 'image');
    const web = await fetch(`${server.baseUrl}/api/clip/${res.body.clip.id}`);
    assert.equal(web.status, 200);
    assert.equal(web.headers.get('content-type'), 'image/png');
    assert.deepEqual(Buffer.from(await web.arrayBuffer()), png);
    const missing = await fetch(`${server.baseUrl}/api/clip/not-a-clip`);
    assert.equal(missing.status, 404);

    const mobileBase = `http://127.0.0.1:${server.ports.mobile}`;
    const code = (await apiJson(server.baseUrl, '/api/snapshot')).body.mobile.code;
    const linked = await apiJson(mobileBase, '/m/link', { method: 'POST', body: { code, name: 'Test Phone' } });
    const token = linked.body.token;
    const phone = await fetch(`${mobileBase}/m/clip/${res.body.clip.id}`, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(phone.status, 200);
    assert.deepEqual(Buffer.from(await phone.arrayBuffer()), png);
    const bare = await fetch(`${mobileBase}/m/clip/${res.body.clip.id}`);
    assert.equal(bare.status, 401);
  });

  await t.test('keeps at most 20 clips and prunes old clip files', async () => {
    for (let i = 1; i <= 21; i++) {
      const name = `many-${i}.png`;
      fs.writeFileSync(path.join(clipsDir, name), png);
      const res = await postAction(server, { type: 'clipboard-set', source: 'mac', kind: 'image', file: name });
      assert.equal(res.body.ok, true);
    }
    const snap = await apiJson(server.baseUrl, '/api/snapshot');
    assert.equal(snap.body.clipboard.history.length, 20);
    assert.equal(snap.body.clipboard.history[0].file, 'many-21.png');
    assert.equal(fs.existsSync(path.join(clipsDir, 'many-21.png')), true);
    assert.equal(fs.existsSync(path.join(clipsDir, 'many-2.png')), true);
    assert.equal(fs.existsSync(path.join(clipsDir, 'many-1.png')), false);
    assert.equal(fs.existsSync(path.join(clipsDir, 'shot.png')), false);
  });

  await t.test('trims the oldest images to keep the clips folder at or under 20 MB', async () => {
    const fourHalf = Buffer.alloc(Math.floor(4.5 * 1024 * 1024), 7);
    for (let i = 1; i <= 5; i++) {
      const name = `huge-${i}.png`;
      fs.writeFileSync(path.join(clipsDir, name), fourHalf);
      const res = await postAction(server, { type: 'clipboard-set', source: 'mac', kind: 'image', file: name });
      assert.equal(res.body.ok, true);
    }
    let total = 0;
    for (const name of fs.readdirSync(clipsDir)) total += fs.statSync(path.join(clipsDir, name)).size;
    assert.ok(total <= 20 * 1024 * 1024, `clips folder is ${total} bytes`);
    const snap = await apiJson(server.baseUrl, '/api/snapshot');
    const imageFiles = snap.body.clipboard.history.filter((c) => c.kind === 'image').map((c) => c.file);
    assert.ok(imageFiles.length <= 20);
    assert.equal(fs.existsSync(path.join(clipsDir, 'huge-5.png')), true);
  });
});

test('shared clipboard captures only when sync is on and emits clipboard events', async (t) => {
  const server = await startTestServer();
  t.after(() => server.cleanup());

  await t.test('clipboard sync is off by default and captures nothing', async () => {
    const snap = await apiJson(server.baseUrl, '/api/snapshot');
    assert.equal(snap.body.settings.clipboardSync, false);
    assert.equal(snap.body.clipboard.enabled, false);
    assert.equal(snap.body.clipboard.current, null);
    const res = await postAction(server, { type: 'clipboard-set', source: 'mac', kind: 'text', text: 'secret' });
    assert.equal(res.body.ok, false);
    const after = await apiJson(server.baseUrl, '/api/snapshot');
    assert.equal(after.body.clipboard.current, null);
    assert.equal(after.body.clipboard.history.length, 0);
  });

  await t.test('turning clipboard sync on captures Mac text into snapshot and history', async () => {
    const set = await postAction(server, { type: 'settings-set', settings: { clipboardSync: true } });
    assert.equal(set.body.ok, true);
    assert.equal(set.body.settings.clipboardSync, true);
    const res = await postAction(server, { type: 'clipboard-set', source: 'mac', kind: 'text', text: 'hello from Mac' });
    assert.equal(res.body.ok, true);
    assert.equal(res.body.clip.id.length > 0, true);
    const snap = await apiJson(server.baseUrl, '/api/snapshot');
    assert.equal(snap.body.clipboard.enabled, true);
    assert.equal(snap.body.clipboard.current.text, 'hello from Mac');
    assert.equal(snap.body.clipboard.current.source, 'mac');
    assert.equal(snap.body.clipboard.current.kind, 'text');
    assert.equal(snap.body.clipboard.history.length, 1);

    const dup = await postAction(server, { type: 'clipboard-set', source: 'mac', kind: 'text', text: 'hello from Mac' });
    assert.equal(dup.body.ok, true);
    assert.equal(dup.body.duplicate, true);
    const snap2 = await apiJson(server.baseUrl, '/api/snapshot');
    assert.equal(snap2.body.clipboard.history.length, 1);

    const huge = await postAction(server, { type: 'clipboard-set', source: 'mac', kind: 'text', text: 'x'.repeat(100001) });
    assert.equal(huge.body.ok, false);

    const file = path.join(server.dataDir, 'clipboard.json');
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(saved.history[0].text, 'hello from Mac');
  });

  await t.test('clipboard history is newest first and the SSE stream announces new clips', async () => {
    const stream = readSse(`${server.baseUrl}/api/events`, {}, (text) => text.includes('event: clipboard'));
    await new Promise((r) => setTimeout(r, 150));
    const res = await postAction(server, { type: 'clipboard-set', source: 'phone', kind: 'text', text: 'from the phone' });
    assert.equal(res.body.ok, true);
    const sse = await stream;
    assert.match(sse.text, /event: clipboard\ndata: \{/);
    const history = await postAction(server, { type: 'clipboard-history' });
    assert.equal(history.body.ok, true);
    assert.equal(history.body.history[0].text, 'from the phone');
    assert.equal(history.body.history[0].source, 'phone');
    assert.equal(history.body.history[1].text, 'hello from Mac');
  });

  await t.test('a linked phone can send clipboard text to the Mac', async () => {
    const mobileBase = `http://127.0.0.1:${server.ports.mobile}`;
    const code = (await apiJson(server.baseUrl, '/api/snapshot')).body.mobile.code;
    const linked = await apiJson(mobileBase, '/m/link', { method: 'POST', body: { code, name: 'Test Phone' } });
    assert.equal(linked.body.ok, true);
    const res = await apiJson(mobileBase, '/m/action', {
      method: 'POST',
      body: { type: 'clipboard-set', kind: 'text', text: 'shared from phone' },
      headers: { Authorization: `Bearer ${linked.body.token}` },
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.ok, true);
    const snap = await apiJson(server.baseUrl, '/api/snapshot');
    assert.equal(snap.body.clipboard.current.text, 'shared from phone');
    assert.equal(snap.body.clipboard.current.source, 'phone');
    const mobileState = await apiJson(mobileBase, '/m/state', {
      headers: { Authorization: `Bearer ${linked.body.token}` },
    });
    assert.equal(mobileState.body.clipboard.current.text, 'shared from phone');
  });

  await t.test('clipboard-clear empties the current clip and history', async () => {
    const res = await postAction(server, { type: 'clipboard-clear' });
    assert.equal(res.body.ok, true);
    const snap = await apiJson(server.baseUrl, '/api/snapshot');
    assert.equal(snap.body.clipboard.current, null);
    assert.equal(snap.body.clipboard.history.length, 0);
    const saved = JSON.parse(fs.readFileSync(path.join(server.dataDir, 'clipboard.json'), 'utf8'));
    assert.equal(saved.history.length, 0);
  });
});
test('control deck sets volume and brightness through the Mac', async (t) => {
  const server = await startTestServer();
  t.after(() => server.cleanup());
  const mobileBase = `http://127.0.0.1:${server.ports.mobile}`;
  const code = (await apiJson(server.baseUrl, '/api/snapshot')).body.mobile.code;
  const linked = await apiJson(mobileBase, '/m/link', { method: 'POST', body: { code, name: 'Test Phone' } });
  const token = linked.body.token;
  const headers = { Authorization: `Bearer ${token}` };
  const act = (body) => apiJson(mobileBase, '/m/action', { method: 'POST', body, headers });

  const vol = await act({ type: 'volume-set', entityId: DEVICE_ID, level: 40 });
  assert.equal(vol.body.ok, true);
  assert.equal(vol.body.level, 40);
  assert.equal(vol.body.steps, 6);
  assert.equal(vol.body.controls.volume, 40);

  const bright = await act({ type: 'brightness-set', entityId: DEVICE_ID, level: 50 });
  assert.equal(bright.body.ok, true);
  assert.equal(bright.body.brightness, 128);
  assert.equal(bright.body.controls.brightness, 50);

  const state = await apiJson(mobileBase, '/m/state', { headers });
  assert.equal(state.body.controls.volume, 40);
  assert.equal(state.body.controls.brightness, 50);
  const snap = await apiJson(server.baseUrl, '/api/snapshot');
  assert.equal(snap.body.controls.volume, 40);
  assert.equal(snap.body.controls.brightness, 50);

  const calls = server.calls();
  assert.ok(calls.includes('shell media volume --stream 3 --set 6'));
  assert.ok(calls.includes('shell settings put system screen_brightness 128'));

  // Mute reaches zero steps and clamps out-of-range input safely.
  const mute = await act({ type: 'volume-set', entityId: DEVICE_ID, level: 0 });
  assert.equal(mute.body.ok, true);
  assert.equal(mute.body.steps, 0);
  assert.ok(server.calls().includes('shell media volume --stream 3 --set 0'));

  const badVol = await act({ type: 'volume-set', entityId: DEVICE_ID, level: 'loud' });
  assert.equal(badVol.body.ok, false);
  assert.match(badVol.body.error, /0 and 100/);
  const badBright = await act({ type: 'brightness-set', entityId: DEVICE_ID });
  assert.equal(badBright.body.ok, false);
  assert.match(badBright.body.error, /0 and 100/);

  // Screenshot from the deck saves on the Mac.
  const shot = await act({ type: 'screenshot', entityId: DEVICE_ID });
  assert.equal(shot.body.ok, true);
  assert.match(shot.body.message, /Screenshot saved/);
});

test('ring-phone reaches the linked phone over SSE and the phone toggles rules', async (t) => {
  const server = await startTestServer();
  t.after(() => server.cleanup());
  const first = await apiJson(server.baseUrl, '/api/snapshot');
  assert.deepEqual(first.body.rules.map((r) => r.id), ['usb-wireless', 'drop-ring', 'net-reconnect']);

  const offlineRing = await postAction(server, { type: 'ring-phone' });
  assert.equal(offlineRing.body.ok, false);

  const mobileBase = `http://127.0.0.1:${server.ports.mobile}`;
  const code = first.body.mobile.code;
  const linked = await apiJson(mobileBase, '/m/link', { method: 'POST', body: { code, name: 'Test Phone' } });
  const headers = { Authorization: `Bearer ${linked.body.token}` };
  const act = (body) => apiJson(mobileBase, '/m/action', { method: 'POST', body, headers });

  const stateRes = await apiJson(mobileBase, '/m/state', { headers });
  assert.equal(stateRes.body.ok, true);
  const dropRule = stateRes.body.rules.find((r) => r.id === 'drop-ring');
  assert.equal(dropRule.enabled, true);
  assert.deepEqual(dropRule.then, ['ring-phone', 'notify']);

  const controller = new AbortController();
  const evRes = await fetch(`${mobileBase}/m/events`, { headers, signal: controller.signal });
  const reader = evRes.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  const readUntil = async (marker) => {
    while (!buf.includes(marker)) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
    }
    return buf;
  };
  t.after(() => { try { controller.abort(); } catch {} });
  await readUntil('event: hello');

  const ring = await postAction(server, { type: 'ring-phone' });
  assert.equal(ring.body.ok, true);
  assert.equal(ring.body.sent, 1);
  await readUntil('event: ring');
  const m = /event: ring\ndata: (.+)/.exec(buf);
  assert.ok(m, 'ring event reaches the phone');
  const payload = JSON.parse(m[1]);
  assert.ok(payload.label.length > 0);
  assert.equal(payload.rule, '');
  assert.ok(payload.eventId.startsWith('ring-'));
  let snap = (await apiJson(server.baseUrl, '/api/snapshot')).body;
  assert.ok(snap.logs.some((l) => l.text === `Ringing ${payload.label} from the Mac.`));

  // Toggling a rule from the phone persists on the Mac.
  const toggled = await act({ type: 'rule-toggle', id: 'net-reconnect', enabled: false });
  assert.equal(toggled.body.ok, true);
  assert.equal(toggled.body.rule.enabled, false);
  snap = (await apiJson(server.baseUrl, '/api/snapshot')).body;
  assert.equal(snap.rules.find((r) => r.id === 'net-reconnect').enabled, false);
  const cfg = JSON.parse(fs.readFileSync(path.join(server.dataDir, 'config.json'), 'utf8'));
  assert.equal(cfg.rules.find((r) => r.id === 'net-reconnect').enabled, false);
  assert.ok(snap.logs.some((l) => l.text.includes('Rule “Network changed → reconnect” is off.')));

  const bad = await act({ type: 'rule-toggle', id: 'net-reconnect', enabled: 'yes' });
  assert.equal(bad.body.ok, false);
});

test('unlock-phone is gated by the setting and checks nonces end to end', async (t) => {
  const server = await startTestServer();
  t.after(() => server.cleanup());
  const mobileBase = `http://127.0.0.1:${server.ports.mobile}`;
  const snap = (await apiJson(server.baseUrl, '/api/snapshot')).body;
  assert.equal(snap.settings.allowRemoteUnlock, false);
  const code = snap.mobile.code;
  const linked = await apiJson(mobileBase, '/m/link', { method: 'POST', body: { code, name: 'Test Phone' } });
  const headers = { Authorization: `Bearer ${linked.body.token}` };
  const act = (body) => apiJson(mobileBase, '/m/action', { method: 'POST', body, headers });

  // Off by default: nothing is sent to the phone.
  const blocked = await postAction(server, { type: 'unlock-phone' });
  assert.equal(blocked.body.ok, false);
  assert.match(blocked.body.error, /turned off/i);

  const on = await postAction(server, { type: 'settings-set', settings: { allowRemoteUnlock: true } });
  assert.equal(on.body.ok, true);
  assert.equal(on.body.settings.allowRemoteUnlock, true);

  const controller = new AbortController();
  const evRes = await fetch(`${mobileBase}/m/events`, { headers, signal: controller.signal });
  const reader = evRes.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  const readUntil = async (marker, from = 0) => {
    while (!buf.slice(from).includes(marker)) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
    }
  };
  t.after(() => { try { controller.abort(); } catch {} });
  await readUntil('event: hello');
  let cursor = buf.length;

  const first = await postAction(server, { type: 'unlock-phone' });
  assert.equal(first.body.ok, true);
  await readUntil('event: unlock-request', cursor);
  let m = /event: unlock-request\ndata: ([^\n]+)/.exec(buf.slice(cursor));
  assert.ok(m, 'unlock-request SSE arrives');
  const firstReq = JSON.parse(m[1]);
  assert.ok(firstReq.nonce.length >= 16);
  assert.ok(firstReq.macName.length > 0);
  cursor += m.index + m[0].length;

  // A wrong or stale nonce is ignored.
  const stale = await act({ type: 'unlock-result', ok: true, nonce: 'not-the-nonce' });
  assert.deepEqual(stale.body, { ok: true, ignored: true });
  let cur = (await apiJson(server.baseUrl, '/api/snapshot')).body;
  assert.equal(cur.logs.some((l) => /Phone unlocked from the Mac/.test(l.text)), false);

  // Cancelling on the phone logs the failure and settlements clear the pending request.
  const cancelled = await act({ type: 'unlock-result', ok: false, nonce: firstReq.nonce });
  assert.deepEqual(cancelled.body, { ok: true, applied: true });
  cur = (await apiJson(server.baseUrl, '/api/snapshot')).body;
  assert.ok(cur.logs.some((l) => l.text === 'Unlock was cancelled on the phone.'));

  const second = await postAction(server, { type: 'unlock-phone' });
  assert.equal(second.body.ok, true);
  await readUntil('event: unlock-request', cursor);
  m = /event: unlock-request\ndata: ([^\n]+)/.exec(buf.slice(cursor));
  assert.ok(m, 'second unlock-request SSE arrives');
  const secondReq = JSON.parse(m[1]);
  assert.notEqual(secondReq.nonce, firstReq.nonce);
  cursor += m.index + m[0].length;

  // Replaying the old nonce after a new request is ignored; the fresh nonce succeeds.
  const replay = await act({ type: 'unlock-result', ok: true, nonce: firstReq.nonce });
  assert.deepEqual(replay.body, { ok: true, ignored: true });
  const success = await act({ type: 'unlock-result', ok: true, nonce: secondReq.nonce });
  assert.deepEqual(success.body, { ok: true, applied: true });
  cur = (await apiJson(server.baseUrl, '/api/snapshot')).body;
  assert.ok(cur.logs.some((l) => l.text === 'Phone unlocked from the Mac.'));

  // Turning the setting back off blocks new requests.
  await postAction(server, { type: 'settings-set', settings: { allowRemoteUnlock: false } });
  const off = await postAction(server, { type: 'unlock-phone' });
  assert.equal(off.body.ok, false);
});
