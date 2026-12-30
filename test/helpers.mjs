import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import dgram from 'node:dgram';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(HERE, '..');
export const SERVER_ENTRY = path.join(REPO_ROOT, 'server.mjs');
export const CLI_ENTRY = path.join(REPO_ROOT, 'bin', 'adbanchor');
export const MCP_ENTRY = path.join(REPO_ROOT, 'mcp.mjs');
export const FAKE_ADB = path.join(REPO_ROOT, 'test', 'fixtures', 'fake-adb.sh');
export const FAKE_SCRCPY = path.join(REPO_ROOT, 'test', 'fixtures', 'fake-scrcpy.sh');

export const USB_SERIAL = 'fake-serial';
export const DEVICE_ID = 'dev:deadbeef00000001';
export const DEVICE_NAME = 'Pixel 9';
export const TEST_APK = 'ADB-Anchor-Test.apk';
export const DEVICE_LINE = `${USB_SERIAL}\tdevice product:fake model:Pixel_9 device:fake transport_id:1`;

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function waitFor(check, { timeout = 12000, interval = 50, label = 'condition' } = {}) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    try {
      last = await check();
      if (last) return last;
    } catch (e) {
      last = e;
    }
    await sleep(interval);
  }
  throw new Error(`Timed out waiting for ${label}${last instanceof Error ? `: ${last.message}` : ''}`);
}

async function bindTcp() {
  const server = net.createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return server;
}

async function bindUdp() {
  const socket = dgram.createSocket('udp4');
  await new Promise((resolve, reject) => {
    socket.once('error', reject);
    socket.bind(0, '127.0.0.1', resolve);
  });
  return socket;
}

export async function freePorts() {
  const tcp = await Promise.all([bindTcp(), bindTcp()]);
  const udp = await bindUdp();
  const ports = {
    http: tcp[0].address().port,
    mobile: tcp[1].address().port,
    discovery: udp.address().port,
  };
  await Promise.all([
    new Promise((r) => tcp[0].close(r)),
    new Promise((r) => tcp[1].close(r)),
    new Promise((r) => udp.close(r)),
  ]);
  return ports;
}

export async function resolveFreeTcpPort() {
  const server = await bindTcp();
  const port = server.address().port;
  await new Promise((r) => server.close(r));
  return port;
}

export async function apiJson(baseUrl, pathname, { method = 'GET', body, headers } = {}) {
  const mergedHeaders = { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(headers || {}) };
  const res = await fetch(baseUrl + pathname, {
    method,
    headers: Object.keys(mergedHeaders).length ? mergedHeaders : undefined,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { json = null; }
  return { status: res.status, body: json, text };
}

export async function postAction(server, body) {
  return apiJson(server.baseUrl, '/api/action', { method: 'POST', body });
}

export async function startTestServer({ devices = [DEVICE_LINE], waitForDevice = true, extraEnv = {}, freshConfig = false } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'adbanchor-test-'));
  const fakeDir = path.join(home, 'fake-adb');
  fs.mkdirSync(fakeDir, { recursive: true });
  const dataDir = path.join(home, 'Library', 'Application Support', 'ADB Anchor');
  fs.mkdirSync(dataDir, { recursive: true });
  if (!freshConfig) fs.writeFileSync(path.join(dataDir, 'config.json'), JSON.stringify({
    endpoints: {},
    selectedId: null,
    epSeq: 0,
    knownUsb: [],
    mobileCode: null,
    mobileTokens: {},
    settings: { keepRunning: false, launchAtLogin: false, notify: false, webhookUrl: '', shotsDir: '' },
    healStats: {},
  }, null, 2));
  const devicesFile = path.join(fakeDir, 'devices');
  if (devices.length) fs.writeFileSync(devicesFile, devices.join('\n') + '\n');

  const ports = await freePorts();
  const baseUrl = `http://127.0.0.1:${ports.http}`;
  const env = {
    ...process.env,
    HOME: home,
    ADB_PATH: FAKE_ADB,
    FAKE_ADB_DIR: fakeDir,
    ADB_ANCHOR_PORT: String(ports.http),
    ADB_ANCHOR_MOBILE_PORT: String(ports.mobile),
    ADB_ANCHOR_DISCOVERY_PORT: String(ports.discovery),
    ADB_ANCHOR_URL: baseUrl,
    ADB_ANCHOR_UPDATE_CHECK: '0',
    ADB_ANCHOR_OPEN: '/usr/bin/true',
    SCRCPY_PATH: 'off',
    ...extraEnv,
  };

  let logs = '';
  const proc = spawn(process.execPath, [SERVER_ENTRY], {
    cwd: REPO_ROOT,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  proc.stdout.on('data', (chunk) => { logs += chunk.toString(); });
  proc.stderr.on('data', (chunk) => { logs += chunk.toString(); });

  const server = {
    home,
    fakeDir,
    dataDir,
    ports,
    baseUrl,
    env,
    proc,
    logs: () => logs,
    async stop() {
      if (proc.exitCode !== null || proc.signalCode) return;
      proc.kill('SIGTERM');
      const exited = await Promise.race([
        new Promise((resolve) => proc.once('exit', () => resolve(true))),
        sleep(2500).then(() => false),
      ]);
      if (!exited) {
        proc.kill('SIGKILL');
        await new Promise((resolve) => proc.once('exit', resolve));
      }
    },
    async cleanup() {
      await server.stop();
      try { fs.rmSync(home, { recursive: true, force: true }); } catch {}
    },
    writeDevices(lines) {
      if (!lines.length) fs.writeFileSync(devicesFile, '');
      else fs.writeFileSync(devicesFile, lines.join('\n') + '\n');
    },
    sentinel(name, content = '') {
      fs.writeFileSync(path.join(fakeDir, name), content);
    },
    clearSentinel(name) {
      try { fs.rmSync(path.join(fakeDir, name), { force: true }); } catch {}
    },
    calls() {
      try { return fs.readFileSync(path.join(fakeDir, 'calls.log'), 'utf8'); } catch { return ''; }
    },
  };

  try {
    await waitFor(async () => {
      if (proc.exitCode !== null) throw new Error(`server exited early (${proc.exitCode}): ${logs}`);
      const r = await fetch(baseUrl + '/api/health');
      return r.ok;
    }, { timeout: 15000, label: 'server health' });

    if (waitForDevice && devices.length) {
      await waitFor(async () => {
        const snap = await apiJson(baseUrl, '/api/snapshot');
        const entity = snap.body?.entities?.find((e) => e.id === DEVICE_ID);
        return entity && entity.online && entity.name === DEVICE_NAME && entity.androidId === 'deadbeef00000001';
      }, { timeout: 10000, label: 'fake device metadata' });
    }
  } catch (e) {
    await server.cleanup();
    throw new Error(`${e.message}\n--- server logs ---\n${logs}`);
  }

  return server;
}

export function runCli(args, { env = process.env, timeoutMs = 25000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(CLI_ENTRY, args, {
      cwd: REPO_ROOT,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    child.stdout.on('data', (chunk) => { stdout += chunk.toString(); });
    child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, timeoutMs);
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal, stdout, stderr, timedOut });
    });
  });
}

export function runMcp(messages, { env = process.env, timeoutMs = 25000, args = [] } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [MCP_ENTRY, ...args], {
      cwd: REPO_ROOT,
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    child.stdout.on('data', (chunk) => { stdout += chunk.toString(); });
    child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, timeoutMs);
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      const rawLines = stdout.split('\n').map((line) => line.trim()).filter(Boolean);
      const responses = [];
      for (const line of rawLines) {
        try { responses.push(JSON.parse(line)); } catch { /* leave raw line for inspection */ }
      }
      resolve({ code, signal, stdout, stderr, rawLines, responses, timedOut });
    });
    for (const message of messages) {
      child.stdin.write((typeof message === 'string' ? message : JSON.stringify(message)) + '\n');
    }
    child.stdin.end();
  });
}
