import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, runCli, runMcp, DEVICE_ID } from './helpers.mjs';

async function callTool(server, name, args = {}) {
  const res = await runMcp([
    { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
  ], { env: server.env, timeoutMs: 20000 });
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
