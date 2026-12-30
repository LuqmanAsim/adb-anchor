import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startTestServer, runCli, runMcp, apiJson, DEVICE_ID } from './helpers.mjs';

async function callTool(server, name, args = {}, env = server.env) {
  const res = await runMcp([
    { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
  ], { env, timeoutMs: 20000 });
  assert.equal(res.code, 0, res.stderr);
  assert.equal(res.responses.length, 1, res.stdout + res.stderr);
  const response = res.responses[0];
  assert.ok(response.result, JSON.stringify(response));
  return response.result;
}

test('agent app tools run through the CLI with the expected adb argv', async (t) => {
  const server = await startTestServer();
  t.after(() => server.cleanup());

  const open = await runCli(['open-url', 'https://example.com/a?b=1', '--json'], { env: server.env });
  assert.equal(open.code, 0, open.stderr);
  assert.equal(JSON.parse(open.stdout).ok, true);
  assert.match(server.calls(), /-s fake-serial shell am start -a android\.intent\.action\.VIEW -d https:\/\/example\.com\/a\?b=1/);

  const custom = await runCli(['open-url', 'myapp://open/item', '--json'], { env: server.env });
  assert.equal(custom.code, 0, custom.stderr);
  assert.equal(JSON.parse(custom.stdout).ok, true);

  const badUrl = await runCli(['open-url', 'file:///etc/passwd', '--json'], { env: server.env });
  assert.equal(badUrl.code, 1);
  assert.equal(JSON.parse(badUrl.stdout).ok, false);
  assert.match(JSON.parse(badUrl.stdout).error, /valid http, https or app link/);

  const launch = await runCli(['launch-app', 'com.example.notes', '--json'], { env: server.env });
  assert.equal(launch.code, 0, launch.stderr);
  assert.equal(JSON.parse(launch.stdout).ok, true);
  assert.match(server.calls(), /-s fake-serial shell monkey -p com\.example\.notes -c android\.intent\.category\.LAUNCHER 1/);

  const badPkg = await runCli(['launch-app', 'not a package', '--json'], { env: server.env });
  assert.equal(badPkg.code, 1);
  assert.match(JSON.parse(badPkg.stdout).error, /package name/);

  const stop = await runCli(['stop-app', 'com.example.notes', '--json'], { env: server.env });
  assert.equal(stop.code, 0, stop.stderr);
  assert.equal(JSON.parse(stop.stdout).ok, true);
  assert.match(server.calls(), /-s fake-serial shell am force-stop com\.example\.notes/);

  const packages = await runCli(['packages', '--json'], { env: server.env });
  assert.equal(packages.code, 0, packages.stderr);
  const pkgJson = JSON.parse(packages.stdout);
  assert.deepEqual(pkgJson.packages, ['com.example.notes', 'org.test.app']);
  assert.match(server.calls(), /-s fake-serial shell pm list packages -3/);

  const human = await runCli(['packages'], { env: server.env });
  assert.equal(human.code, 0, human.stderr);
  assert.equal(human.stdout.trim(), 'com.example.notes\norg.test.app');
});

test('agent app tools run through MCP', async (t) => {
  const server = await startTestServer();
  t.after(() => server.cleanup());

  const opened = await callTool(server, 'open_url', { url: 'https://example.com/deep', device: DEVICE_ID });
  assert.equal(opened.structuredContent.ok, true);
  assert.equal(opened.isError, undefined);
  assert.match(server.calls(), /-s fake-serial shell am start -a android\.intent\.action\.VIEW -d https:\/\/example\.com\/deep/);

  const launched = await callTool(server, 'launch_app', { package: 'com.example.notes', device: DEVICE_ID });
  assert.equal(launched.structuredContent.ok, true);
  assert.match(server.calls(), /-s fake-serial shell monkey -p com\.example\.notes -c android\.intent\.category\.LAUNCHER 1/);

  const stopped = await callTool(server, 'stop_app', { package: 'com.example.notes', device: DEVICE_ID });
  assert.equal(stopped.structuredContent.ok, true);
  assert.match(server.calls(), /-s fake-serial shell am force-stop com\.example\.notes/);

  const listed = await callTool(server, 'list_packages', { device: DEVICE_ID });
  assert.equal(listed.structuredContent.ok, true);
  assert.deepEqual(listed.structuredContent.packages, ['com.example.notes', 'org.test.app']);
});

test('agent file and input tools run through the CLI', async (t) => {
  const server = await startTestServer();
  t.after(() => server.cleanup());

  const source = path.join(server.home, 'note.txt');
  fs.writeFileSync(source, 'hello from mac');

  const pushed = await runCli(['push', source, '--json'], { env: server.env });
  assert.equal(pushed.code, 0, pushed.stderr);
  const pushJson = JSON.parse(pushed.stdout);
  assert.equal(pushJson.ok, true);
  assert.equal(pushJson.remote, '/sdcard/Download/note.txt');
  assert.match(server.calls(), new RegExp(`-s fake-serial push ${source.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} /sdcard/Download/note\\.txt`));

  const missing = await runCli(['push', path.join(server.home, 'missing.txt'), '--json'], { env: server.env });
  assert.equal(missing.code, 1);
  assert.match(JSON.parse(missing.stdout).error, /File not found/);

  const destination = path.join(server.home, 'pulled.txt');
  const pulled = await runCli(['pull', '/sdcard/Download/note.txt', destination, '--json'], { env: server.env });
  assert.equal(pulled.code, 0, pulled.stderr);
  assert.equal(JSON.parse(pulled.stdout).ok, true);
  assert.equal(fs.readFileSync(destination, 'utf8'), 'FAKEMP4');
  assert.match(server.calls(), new RegExp(`-s fake-serial pull /sdcard/Download/note\\.txt ${destination.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));

  const relativeRemote = await runCli(['pull', 'sdcard/Download/note.txt', destination, '--json'], { env: server.env });
  assert.equal(relativeRemote.code, 1);
  assert.match(JSON.parse(relativeRemote.stdout).error, /absolute path|no \.\./);
  const dotdotRemote = await runCli(['pull', '/sdcard/../secret', destination, '--json'], { env: server.env });
  assert.equal(dotdotRemote.code, 1);
  assert.match(JSON.parse(dotdotRemote.stdout).error, /no \.\./);

  server.sentinel('pull-fail');
  const failedPull = await runCli(['pull', '/sdcard/Download/note.txt', path.join(server.home, 'nope.txt'), '--json'], { env: server.env });
  server.clearSentinel('pull-fail');
  assert.equal(failedPull.code, 1);
  assert.match(JSON.parse(failedPull.stdout).error, /Couldn/);

  const typed = await runCli(['input', 'text', 'hunter2', '--json'], { env: server.env });
  assert.equal(typed.code, 0, typed.stderr);
  assert.equal(JSON.parse(typed.stdout).ok, true);
  assert.match(server.calls(), /-s fake-serial shell input text hunter2/);
  const snap = await apiJson(server.baseUrl, '/api/snapshot');
  assert.equal(JSON.stringify(snap.body.logs).includes('hunter2'), false);
  assert.equal(server.logs().includes('hunter2'), false);

  const badText = await runCli(['input', 'text', 'hello;rm', '--json'], { env: server.env });
  assert.equal(badText.code, 1);
  assert.match(JSON.parse(badText.stdout).error, /Text must be/);

  const key = await runCli(['input', 'keyevent', 'home', '--json'], { env: server.env });
  assert.equal(key.code, 0, key.stderr);
  assert.equal(JSON.parse(key.stdout).value, 'HOME');
  assert.match(server.calls(), /-s fake-serial shell input keyevent HOME/);

  const badKey = await runCli(['input', 'keyevent', 'VOLUME_UP', '--json'], { env: server.env });
  assert.equal(badKey.code, 1);
  assert.match(JSON.parse(badKey.stdout).error, /keyevent must be one of/);
});

test('agent file and input tools enforce MCP scopes and redact input text', async (t) => {
  const server = await startTestServer();
  t.after(() => server.cleanup());
  const source = path.join(server.home, 'mcp-note.txt');
  fs.writeFileSync(source, 'mcp file');

  const deniedFiles = await callTool(server, 'push_file', { path: source, device: DEVICE_ID });
  assert.equal(deniedFiles.isError, true);
  assert.match(deniedFiles.structuredContent.error, /files.*MCP scope/);

  const filesEnv = { ...server.env, ADB_ANCHOR_MCP_ALLOW: 'read,device,files' };
  const pushed = await callTool(server, 'push_file', { path: source, device: DEVICE_ID }, filesEnv);
  assert.equal(pushed.structuredContent.ok, true);
  assert.match(server.calls(), /-s fake-serial push .*mcp-note\.txt \/sdcard\/Download\/mcp-note\.txt/);

  const destination = path.join(server.home, 'mcp-pulled.txt');
  const pulled = await callTool(server, 'pull_file', { remote: '/sdcard/Download/mcp-note.txt', local: destination, device: DEVICE_ID }, filesEnv);
  assert.equal(pulled.structuredContent.ok, true);
  assert.equal(fs.readFileSync(destination, 'utf8'), 'FAKEMP4');

  const deniedInput = await callTool(server, 'input_text', { text: 'mcp-secret', device: DEVICE_ID }, filesEnv);
  assert.equal(deniedInput.isError, true);
  assert.match(deniedInput.structuredContent.error, /dangerous.*MCP scope/);
  const deniedKey = await callTool(server, 'key_event', { key: 'HOME', device: DEVICE_ID }, filesEnv);
  assert.equal(deniedKey.isError, true);
  assert.match(deniedKey.structuredContent.error, /dangerous.*MCP scope/);

  const dangerousEnv = { ...server.env, ADB_ANCHOR_MCP_ALLOW: 'read,device,files,dangerous' };
  const typed = await callTool(server, 'input_text', { text: 'mcp-secret', device: DEVICE_ID }, dangerousEnv);
  assert.equal(typed.structuredContent.ok, true);
  assert.match(server.calls(), /-s fake-serial shell input text mcp-secret/);
  const key = await callTool(server, 'key_event', { key: 'APP_SWITCH', device: DEVICE_ID }, dangerousEnv);
  assert.equal(key.structuredContent.ok, true);
  assert.match(server.calls(), /-s fake-serial shell input keyevent APP_SWITCH/);

  const snap = await apiJson(server.baseUrl, '/api/snapshot');
  assert.equal(JSON.stringify(snap.body.logs).includes('mcp-secret'), false);
  assert.equal(server.logs().includes('mcp-secret'), false);
});
