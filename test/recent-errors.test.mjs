import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startTestServer, runCli, runMcp, DEVICE_ID } from './helpers.mjs';

test('recent-errors CLI returns bounded logcat errors and filters by package', async (t) => {
  const server = await startTestServer();
  t.after(() => server.cleanup());

  const plain = await runCli(['errors'], { env: server.env });
  assert.equal(plain.code, 0, plain.stderr);
  assert.match(plain.stdout, /AndroidRuntime: FATAL EXCEPTION/);
  assert.match(plain.stdout, /WifiService/);
  assert.match(server.calls(), /-s fake-serial shell logcat -d -t 400 \*:E/);

  const filtered = await runCli(['errors', '--package', 'com.example.notes', '--json'], { env: server.env });
  assert.equal(filtered.code, 0, filtered.stderr);
  const filteredJson = JSON.parse(filtered.stdout);
  assert.equal(filteredJson.ok, true);
  assert.equal(filteredJson.package, 'com.example.notes');
  assert.equal(filteredJson.lines.length, 2);
  assert.match(filteredJson.lines.join('\n'), /com\.example\.notes|AndroidRuntime/);
  assert.equal(filteredJson.lines.some((l) => l.includes('WifiService')), false);
  assert.match(server.calls(), /-s fake-serial shell pidof com\.example\.notes/);

  const badPackage = await runCli(['errors', '--package', 'not a package', '--json'], { env: server.env });
  assert.equal(badPackage.code, 1);
  assert.match(JSON.parse(badPackage.stdout).error, /package name/);

  const limited = await runCli(['errors', '--lines', '1', '--json'], { env: server.env });
  assert.equal(limited.code, 0, limited.stderr);
  const limitedJson = JSON.parse(limited.stdout);
  assert.equal(limitedJson.lines.length, 1);
  assert.match(limitedJson.lines[0], /WifiService/);

  const badLines = await runCli(['errors', '--lines', '99', '--json'], { env: server.env });
  assert.notEqual(badLines.code, 0);

  const bigLines = Array.from({ length: 120 }, (_, i) => `12-31 10:00:${String(i).padStart(2, '0')}.000 4242 4242 E BigTag: error line ${i} ${'x'.repeat(250)}`);
  fs.writeFileSync(path.join(server.fakeDir, 'errors'), bigLines.join('\n') + '\n');
  const bounded = await runCli(['errors', '--json'], { env: server.env });
  assert.equal(bounded.code, 0, bounded.stderr);
  const boundedJson = JSON.parse(bounded.stdout);
  assert.equal(boundedJson.ok, true);
  assert.ok(boundedJson.count <= 50);
  assert.ok(boundedJson.bytes <= 8192);
  assert.ok(Buffer.byteLength(boundedJson.lines.join('\n'), 'utf8') <= 8192);
  assert.equal(boundedJson.truncated, true);
  assert.match(boundedJson.lines[boundedJson.lines.length - 1], /error line 119/);
  fs.unlinkSync(path.join(server.fakeDir, 'errors'));

  server.sentinel('errors-fail');
  const failed = await runCli(['errors', '--json'], { env: server.env });
  server.clearSentinel('errors-fail');
  assert.equal(failed.code, 1);
  assert.equal(JSON.parse(failed.stdout).ok, false);
});

test('MCP recent_errors tool, resources and fix-connection prompt', async (t) => {
  const server = await startTestServer();
  t.after(() => server.cleanup());

  const res = await runMcp([
    { jsonrpc: '2.0', id: 1, method: 'tools/list' },
    { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'recent_errors', arguments: { device: DEVICE_ID, lines: 2 } } },
    { jsonrpc: '2.0', id: 3, method: 'resources/list' },
    { jsonrpc: '2.0', id: 4, method: 'resources/read', params: { uri: 'anchor://snapshot' } },
    { jsonrpc: '2.0', id: 5, method: 'resources/read', params: { uri: 'anchor://diagnosis' } },
    { jsonrpc: '2.0', id: 6, method: 'resources/read', params: { uri: 'anchor://devices' } },
    { jsonrpc: '2.0', id: 7, method: 'prompts/list' },
    { jsonrpc: '2.0', id: 8, method: 'prompts/get', params: { name: 'fix-connection', arguments: { device: DEVICE_ID } } },
    { jsonrpc: '2.0', id: 9, method: 'resources/read', params: { uri: 'anchor://nope' } },
  ], { env: server.env, timeoutMs: 25000 });
  assert.equal(res.code, 0, res.stderr);
  const byId = new Map(res.responses.map((r) => [r.id, r]));

  const names = byId.get(1).result.tools.map((tool) => tool.name);
  assert.ok(names.includes('recent_errors'));

  const errors = byId.get(2).result.structuredContent;
  assert.equal(errors.ok, true);
  assert.equal(errors.lines.length, 2);
  assert.match(errors.lines.join('\n'), /WifiService/);

  const resources = byId.get(3).result.resources;
  assert.deepEqual(resources.map((r) => r.uri).sort(), ['anchor://devices', 'anchor://diagnosis', 'anchor://snapshot']);
  for (const r of resources) assert.equal(r.mimeType, 'application/json');

  const snapshotContent = byId.get(4).result.contents[0];
  assert.equal(snapshotContent.uri, 'anchor://snapshot');
  assert.equal(snapshotContent.mimeType, 'application/json');
  const snap = JSON.parse(snapshotContent.text);
  assert.equal(snap.app, 'adb-anchor');
  assert.ok(Array.isArray(snap.entities));
  assert.ok(snap.entities.some((e) => e.id === DEVICE_ID));

  const diag = JSON.parse(byId.get(5).result.contents[0].text);
  assert.ok(diag.diagnosis);
  assert.ok(diag.adb);
  const devices = JSON.parse(byId.get(6).result.contents[0].text);
  assert.ok(devices.devices.some((e) => e.id === DEVICE_ID));

  const prompts = byId.get(7).result.prompts;
  assert.ok(prompts.some((p) => p.name === 'fix-connection'));
  const prompt = byId.get(8).result;
  assert.equal(prompt.messages.length, 1);
  assert.equal(prompt.messages[0].role, 'user');
  assert.match(prompt.messages[0].content.text, /Live diagnosis:/);
  assert.match(prompt.messages[0].content.text, /"diagnosis"/);

  assert.ok(byId.get(9).error);
  assert.equal(byId.get(9).error.code, -32602);
});
