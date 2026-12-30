import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeQr, qrMatrix, qrSvg } from '../lib/qr.mjs';
import { startTestServer, apiJson, postAction } from './helpers.mjs';

const GOLDEN_ADB_ANCHOR = [
  '111111100111001111111',
  '100000100111101000001',
  '101110101111001011101',
  '101110101000101011101',
  '101110101011101011101',
  '100000101000101000001',
  '111111101010101111111',
  '000000001111100000000',
  '101111100010101111100',
  '001010010000101111100',
  '011001110011000000110',
  '000100001010010011110',
  '000010100111001100100',
  '000000001011111110100',
  '111111100110111000010',
  '100000101001110110101',
  '101110101110111010001',
  '101110101110100111000',
  '101110101011001001100',
  '100000100000000001100',
  '111111101111000100110',
];

test('QR encoder matches a known version 1 matrix', () => {
  const qr = encodeQr('ADB-Anchor');
  assert.equal(qr.version, 1);
  assert.equal(qr.size, 21);
  assert.equal(qr.ecc, 'M');
  assert.equal(qr.mask, 2);
  const rows = qr.modules.map((row) => row.map((cell) => (cell ? '1' : '0')).join(''));
  assert.deepEqual(rows, GOLDEN_ADB_ANCHOR);
  assert.deepEqual(qrMatrix('ADB-Anchor'), qr.modules);
});

test('QR encoder picks larger versions as data grows and stays within size limits', () => {
  let lastVersion = 0;
  for (const length of [10, 60, 110, 180, 260, 340]) {
    const qr = encodeQr('a'.repeat(length));
    assert.ok(qr.version > lastVersion);
    assert.equal(qr.size, qr.version * 4 + 17);
    assert.equal(qr.modules.length, qr.size);
    assert.ok(qr.modules.every((row) => row.length === qr.size));
    lastVersion = qr.version;
  }
  assert.throws(() => encodeQr('z'.repeat(800)), /too long/i);
});

test('QR encoder handles UTF-8 byte mode', () => {
  const qr = encodeQr('Café 📱');
  assert.equal(qr.version, 1);
  assert.equal(qr.ecc, 'M');
  assert.equal(qr.modules.length, 21);
});

test('QR SVG has a four-module quiet zone and self-contained styling', () => {
  const svg = qrSvg('ADB-Anchor', { title: 'ADB Anchor phone link' });
  // Version 1 is 21 modules; plus 4 modules on each side = 29.
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.match(svg, /viewBox="0 0 29 29"/);
  assert.match(svg, /<rect width="29" height="29" fill="#ffffff"\/>/);
  assert.match(svg, /shape-rendering="crispEdges"/);
  assert.match(svg, /<title>ADB Anchor phone link<\/title>/);
  const coords = [...svg.matchAll(/M(\d+) (\d+)h(\d+)v1h-\d+z/g)].map((m) => ({
    x: Number(m[1]),
    y: Number(m[2]),
    width: Number(m[3]),
  }));
  assert.ok(coords.length > 0);
  for (const part of coords) {
    assert.ok(part.x >= 4 && part.x + part.width <= 25, `dark run starts inside quiet zone: ${JSON.stringify(part)}`);
    assert.ok(part.y >= 4 && part.y <= 24, `dark run stays inside quiet zone: ${JSON.stringify(part)}`);
  }
  const custom = qrSvg('hello', { margin: 2, size: 120, title: 'A & B' });
  assert.match(custom, /viewBox="0 0 25 25"/);
  assert.match(custom, /width="120" height="120"/);
  assert.match(custom, /<title>A &amp; B<\/title>/);
});

test('mobile-qr issues fresh single-use link codes and renders QR codes over HTTP', async (t) => {
  const server = await startTestServer();
  t.after(() => server.cleanup());
  const mobileBase = `http://127.0.0.1:${server.ports.mobile}`;
  const snapshot = await apiJson(server.baseUrl, '/api/snapshot');
  const persistentCode = snapshot.body.mobile.code;

  const action = await postAction(server, { type: 'mobile-qr' });
  assert.equal(action.status, 200);
  assert.equal(action.body.ok, true);
  const url = new URL(action.body.url);
  assert.equal(url.protocol, 'adbanchor:');
  assert.equal(url.hostname, 'link');
  assert.equal(url.searchParams.get('port'), String(server.ports.mobile));
  const code = url.searchParams.get('code');
  assert.match(code, /^\d{6}$/);
  assert.notEqual(code, persistentCode);
  assert.ok(action.body.svg.startsWith('<svg '));
  assert.ok(action.body.expiresAt > Date.now());

  // The second QR pairing block uses Android's ADB QR format.
  assert.ok(action.body.pairing);
  assert.match(action.body.pairing.url, /^WIFI:T:ADB;S:studio-[A-Za-z0-9]{10};P:[A-Za-z0-9]{10};;$/);
  assert.ok(action.body.pairing.svg.startsWith('<svg '));
  assert.ok(action.body.pairing.expiresAt > Date.now());

  // The short-lived code links once, then is burned; the normal code still works.
  const linked = await apiJson(mobileBase, '/m/link', {
    method: 'POST',
    body: { code, name: 'QR Phone' },
  });
  assert.equal(linked.status, 200);
  assert.equal(linked.body.ok, true);
  const reused = await apiJson(mobileBase, '/m/link', {
    method: 'POST',
    body: { code, name: 'Second Try' },
  });
  assert.equal(reused.status, 403);
  const normal = await apiJson(mobileBase, '/m/link', {
    method: 'POST',
    body: { code: persistentCode, name: 'Typed Phone' },
  });
  assert.equal(normal.status, 200);

  // GET /api/qr.svg?for=link returns SVG plus the URL it encodes.
  const linkSvg = await fetch(`${server.baseUrl}/api/qr.svg?for=link`);
  assert.equal(linkSvg.status, 200);
  assert.match(linkSvg.headers.get('content-type') || '', /^image\/svg\+xml/);
  const linkHeader = linkSvg.headers.get('x-adb-anchor-link');
  assert.match(linkHeader, /^adbanchor:\/\/link\?host=/);
  assert.ok((await linkSvg.text()).startsWith('<svg '));
  const headerCode = new URL(linkHeader).searchParams.get('code');
  const fromHeader = await apiJson(mobileBase, '/m/link', {
    method: 'POST',
    body: { code: headerCode, name: 'Header Phone' },
  });
  assert.equal(fromHeader.status, 200);

  // Arbitrary text can be encoded through ?for=url.
  const urlSvg = await fetch(`${server.baseUrl}/api/qr.svg?for=url&url=${encodeURIComponent('https://example.com/hello?x=1')}`);
  assert.equal(urlSvg.status, 200);
  assert.match(urlSvg.headers.get('content-type') || '', /^image\/svg\+xml/);
  const urlSvgText = await urlSvg.text();
  assert.ok(urlSvgText.startsWith('<svg '));
  assert.match(urlSvgText, /<title>QR code<\/title>/);

  const empty = await fetch(`${server.baseUrl}/api/qr.svg?for=url`);
  assert.equal(empty.status, 400);
  const badKind = await fetch(`${server.baseUrl}/api/qr.svg?for=wat`);
  assert.equal(badKind.status, 400);
  const post = await fetch(`${server.baseUrl}/api/qr.svg?for=url`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(post.status, 405);
});
