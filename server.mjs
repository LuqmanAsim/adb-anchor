#!/usr/bin/env node
// ADB Anchor — a small local server that makes wired + wireless ADB painless on macOS.
// Zero dependencies: Node's standard library + the adb binary already on this Mac.

import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import dgram from 'node:dgram';
import crypto from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SERVER_FILE = fileURLToPath(import.meta.url);
const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_DIR = path.join(os.homedir(), 'Library', 'Application Support', 'ADB Anchor');
const LEGACY_DATA_DIR = path.join(os.homedir(), 'Library', 'Application Support', 'ADB Dock');
const CONFIG_FILE = path.join(DATA_DIR, 'config.json');
const HISTORY_FILE = path.join(DATA_DIR, 'history.jsonl');
const APP_BUNDLE_ID = 'local.adbanchor.app';
const LAUNCH_AGENT_PLIST = path.join(os.homedir(), 'Library', 'LaunchAgents', `${APP_BUNDLE_ID}.plist`);
const AGENT_LOG = path.join(os.homedir(), 'Library', 'Logs', 'ADBAnchor.log');

// Copy the config from the pre-rename app folder once, so saved phones, the access code and settings survive.
function migrateLegacyConfig() {
  try {
    if (fs.existsSync(CONFIG_FILE)) return;
    const legacyConfig = path.join(LEGACY_DATA_DIR, 'config.json');
    if (!fs.existsSync(legacyConfig)) return;
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.copyFileSync(legacyConfig, CONFIG_FILE);
  } catch {}
}
migrateLegacyConfig();

const PORT = Number(process.env.ADB_ANCHOR_PORT || process.env.ADB_DOCK_PORT || 47823);
const HOST = '127.0.0.1';
// The phone app talks to a second, LAN-only listener. Desktop traffic stays on 127.0.0.1.
const MOBILE_PORT = Number(process.env.ADB_ANCHOR_MOBILE_PORT || process.env.ADB_DOCK_MOBILE_PORT || 47824);
// UDP broadcast discovery for the phone app: "where did my Mac go?" on the same LAN.
const DISCOVERY_PORT = Number(process.env.ADB_ANCHOR_DISCOVERY_PORT || process.env.ADB_DOCK_DISCOVERY_PORT || 47825);
const APP_VERSION = '0.2.0';
// Bump only when a field in /api/snapshot is removed or changes meaning. New optional fields keep this stable.
const SNAPSHOT_SCHEMA_VERSION = 1;
const WAIT_DEFAULT_MS = 30000;
const WAIT_MAX_MS = 120000;
const MOBILE_APK = path.join(__dirname, 'ADB-Anchor-Mobile.apk');
const MOBILE_APP_ID = 'local.adbanchor.mobile';
const MOBILE_ACTIVITY = MOBILE_APP_ID + '/.MainActivity';
const OPEN_CMD = process.env.ADB_ANCHOR_OPEN || '/usr/bin/open';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const now = () => Date.now();

// ───────────────────────────── adb binary ─────────────────────────────

function findAdb() {
  const candidates = [
    process.env.ADB_PATH,
    path.join(os.homedir(), 'Library/Android/sdk/platform-tools/adb'),
    '/opt/homebrew/bin/adb',
    '/usr/local/bin/adb',
    path.join(os.homedir(), 'android-tools/platform-tools/adb'),
  ].filter(Boolean);
  for (const c of candidates) if (fs.existsSync(c)) return c;
  try {
    const out = execFileSyncLogin('command -v adb');
    if (out && fs.existsSync(out)) return out;
  } catch {}
  return null;
}
function execFileSyncLogin(cmd) {
  try {
    const { execFileSync } = require('node:child_process');
    return execFileSync('/bin/zsh', ['-lc', cmd], { encoding: 'utf8' }).trim();
  } catch { return ''; }
}
// The app bundle launches us with a minimal PATH, so fall back to a login shell lookup.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const ADB = findAdb();

function findScrcpy() {
  if (process.env.SCRCPY_PATH === 'off' || process.env.SCRCPY_PATH === 'none') return null;
  const candidates = [
    process.env.SCRCPY_PATH,
    '/opt/homebrew/bin/scrcpy',
    '/usr/local/bin/scrcpy',
  ].filter(Boolean);
  for (const c of candidates) if (fs.existsSync(c)) return c;
  try {
    const out = execFileSyncLogin('command -v scrcpy');
    if (out && fs.existsSync(out)) return out;
  } catch {}
  return null;
}
const SCRCPY = findScrcpy();

function adb(args, timeout = 8000) {
  return new Promise((resolve) => {
    if (!ADB) return resolve({ ok: false, out: '', err: 'adb was not found on this Mac', code: -1 });
    execFile(ADB, args, { timeout, maxBuffer: 8 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) {
        const code = typeof error.code === 'number' ? error.code : -1;
        const msg = (stderr || '').trim() || (error.killed ? 'timed out' : error.message);
        resolve({ ok: false, out: stdout || '', err: msg, code });
      } else {
        resolve({ ok: true, out: stdout || '', err: (stderr || '').trim(), code: 0 });
      }
    });
  });
}

// Binary-safe variant for screencap and other commands that return bytes, not text.
function adbBuffer(args, timeout = 15000) {
  return new Promise((resolve) => {
    if (!ADB) return resolve({ ok: false, out: Buffer.alloc(0), err: 'adb was not found on this Mac', code: -1 });
    execFile(ADB, args, { encoding: 'buffer', timeout, maxBuffer: 32 * 1024 * 1024 }, (error, stdout, stderr) => {
      const out = Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout || '');
      const errText = (Buffer.isBuffer(stderr) ? stderr.toString('utf8') : String(stderr || '')).trim();
      if (error) {
        const code = typeof error.code === 'number' ? error.code : -1;
        const msg = errText || (error.killed ? 'timed out' : error.message);
        resolve({ ok: false, out, err: msg, code });
      } else {
        resolve({ ok: true, out, err: errText, code: 0 });
      }
    });
  });
}

function parseDevices(out) {
  const list = [];
  for (const line of out.split('\n')) {
    const t = line.trim();
    if (!t || t.startsWith('List of devices') || t.startsWith('*') || t.startsWith('adb ')) continue;
    const parts = t.split(/\s+/);
    if (parts.length < 2) continue;
    const attrs = {};
    for (const p of parts.slice(2)) {
      const i = p.indexOf(':');
      if (i > 0) attrs[p.slice(0, i)] = p.slice(i + 1);
    }
    list.push({ serial: parts[0], state: parts[1], attrs });
  }
  return list;
}
const isNetworkSerial = (s) => s.includes(':') && !s.startsWith('emulator-');
const isLoopbackSerial = (s) => /^127\.0\.0\.1:\d+$/.test(s);

// ───────────────────────────── config ─────────────────────────────

const SETTINGS_DEFAULTS = { keepRunning: false, launchAtLogin: false, notify: true, webhookUrl: '', shotsDir: '' };
const HEAL_ACTIONS = ['reconnect', 'restartAdb', 'refreshMdns', 'rePairHint'];
const HEAL_LABELS = {
  reconnect: 'reconnect',
  restartAdb: 'restart ADB',
  refreshMdns: 'refresh mDNS',
  rePairHint: 're-pair on phone',
};

function normalizeHealStats(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const out = {};
  for (const action of HEAL_ACTIONS) {
    const a = r[action] && typeof r[action] === 'object' ? r[action] : {};
    out[action] = {
      attempts: Number.isFinite(a.attempts) ? a.attempts : 0,
      wins: Number.isFinite(a.wins) ? a.wins : 0,
      lastAttemptAt: Number.isFinite(a.lastAttemptAt) ? a.lastAttemptAt : null,
      lastWinAt: Number.isFinite(a.lastWinAt) ? a.lastWinAt : null,
    };
  }
  out.lastFix = typeof r.lastFix === 'string' ? r.lastFix : null;
  out.lastCause = typeof r.lastCause === 'string' ? r.lastCause : null;
  out.lastFixAt = Number.isFinite(r.lastFixAt) ? r.lastFixAt : null;
  return out;
}

function normalizeSettings(raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  return {
    keepRunning: s.keepRunning === true,
    launchAtLogin: s.launchAtLogin === true,
    notify: s.notify !== false,
    webhookUrl: typeof s.webhookUrl === 'string' ? s.webhookUrl.trim().slice(0, 2048) : SETTINGS_DEFAULTS.webhookUrl,
    shotsDir: typeof s.shotsDir === 'string' ? s.shotsDir.trim().slice(0, 1024) : SETTINGS_DEFAULTS.shotsDir,
  };
}

function loadConfig() {
  try {
    const raw = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
    return {
      endpoints: raw.endpoints || {},
      selectedId: raw.selectedId || null,
      epSeq: raw.epSeq || 0,
      knownUsb: Array.isArray(raw.knownUsb) ? raw.knownUsb : [],
      mobileCode: /^\d{6}$/.test(raw.mobileCode || '') ? raw.mobileCode : null,
      mobileTokens: raw.mobileTokens && typeof raw.mobileTokens === 'object' ? raw.mobileTokens : {},
      settings: normalizeSettings(raw.settings),
      healStats: normalizeHealStats(raw.healStats),
    };
  } catch {
    return { endpoints: {}, selectedId: null, epSeq: 0, knownUsb: [], mobileCode: null, mobileTokens: {}, settings: { ...SETTINGS_DEFAULTS }, healStats: normalizeHealStats() };
  }
}
const config = loadConfig();
if (!config.healStats) config.healStats = normalizeHealStats();

function recordHealAttempt(action, cause) {
  const st = config.healStats && config.healStats[action];
  if (!st) return;
  st.attempts = (st.attempts || 0) + 1;
  st.lastAttemptAt = now();
  saveConfig();
}
function recordHealWin(action, cause) {
  const st = config.healStats && config.healStats[action];
  if (!st) return;
  st.wins = (st.wins || 0) + 1;
  st.lastWinAt = now();
  config.healStats.lastFix = action;
  config.healStats.lastFixAt = st.lastWinAt;
  config.healStats.lastCause = cause || null;
  saveConfig();
}
function newMobileCode() {
  return String(crypto.randomInt(0, 1000000)).padStart(6, '0');
}
if (!config.mobileCode) config.mobileCode = newMobileCode();
let saveTimer = null;
function saveConfig() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      fs.writeFileSync(CONFIG_FILE, JSON.stringify(config, null, 2));
    } catch (e) { /* ignore */ }
  }, 80);
}
function saveConfigNow() {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(config, null, 2));
  } catch {}
}
// ───────────────────────────── launch at login ─────────────────────────────
// A per-user LaunchAgent starts server.mjs at login. RunAtLoad only: if the helper
// exits, launchd leaves it off until the next login instead of restarting it forever.

function xmlEscape(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
}

function launchAgentPlist() {
  const env = {
    HOME: os.homedir(),
    PATH: '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin',
  };
  for (const key of ['ADB_ANCHOR_PORT', 'ADB_ANCHOR_MOBILE_PORT', 'ADB_PATH']) {
    if (process.env[key]) env[key] = process.env[key];
  }
  const envXml = Object.entries(env)
    .map(([k, v]) => `      <key>${xmlEscape(k)}</key>\n      <string>${xmlEscape(v)}</string>`)
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${xmlEscape(APP_BUNDLE_ID)}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${xmlEscape(process.execPath)}</string>
    <string>${xmlEscape(SERVER_FILE)}</string>
  </array>
  <key>WorkingDirectory</key>
  <string>${xmlEscape(__dirname)}</string>
  <key>EnvironmentVariables</key>
  <dict>
${envXml}
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <false/>
  <key>StandardOutPath</key>
  <string>${xmlEscape(AGENT_LOG)}</string>
  <key>StandardErrorPath</key>
  <string>${xmlEscape(AGENT_LOG)}</string>
</dict>
</plist>
`;
}

function runCommand(file, args, timeout = 8000) {
  return new Promise((resolve) => {
    execFile(file, args, { timeout }, (error, stdout, stderr) => {
      if (error) {
        const code = typeof error.code === 'number' ? error.code : -1;
        const msg = (stderr || '').trim() || (stdout || '').trim() || error.message;
        resolve({ ok: false, out: stdout || '', err: msg, code });
      } else {
        resolve({ ok: true, out: stdout || '', err: (stderr || '').trim(), code: 0 });
      }
    });
  });
}

function launchAgentLoaded() {
  return runCommand('/bin/launchctl', ['print', `gui/${process.getuid()}/${APP_BUNDLE_ID}`], 5000);
}

async function waitForLaunchAgent(loaded, tries = 12) {
  for (let i = 0; i < tries; i++) {
    if ((await launchAgentLoaded()).ok === loaded) return true;
    await sleep(100);
  }
  return false;
}

function scheduleLaunchAgentBootout() {
  // launchd stops a job's own process when it is booted out. When the helper was
  // started at login, that includes this very process, so do it after the HTTP
  // reply is sent, then bring a plain background helper back for the open window.
  const uid = process.getuid();
  const service = `gui/${uid}/${APP_BUNDLE_ID}`;
  const sh = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
  const script = [
    'sleep 0.4',
    `if [ -e ${sh(LAUNCH_AGENT_PLIST)} ]; then exit 0; fi`,
    `/bin/launchctl bootout ${sh(service)} >/dev/null 2>&1 || true`,
    'sleep 0.2',
    `if ! /usr/bin/curl -fsS --max-time 2 ${sh(`http://127.0.0.1:${PORT}/api/health`)} >/dev/null 2>&1; then`,
    `  cd ${sh(__dirname)} || exit 0`,
    `  /usr/bin/nohup ${sh(process.execPath)} ${sh(SERVER_FILE)} >> ${sh(AGENT_LOG)} 2>&1 &`,
    'fi',
  ].join('\n');
  try {
    const child = spawn('/bin/sh', ['-c', script], {
      detached: true,
      stdio: 'ignore',
      env: { ...process.env, HOME: os.homedir() },
    });
    child.unref();
    return true;
  } catch {
    return false;
  }
}

async function setLaunchAtLogin(enabled) {
  const domain = `gui/${process.getuid()}`;
  const service = `${domain}/${APP_BUNDLE_ID}`;
  try {
    if (enabled) {
      fs.mkdirSync(path.dirname(LAUNCH_AGENT_PLIST), { recursive: true });
      fs.mkdirSync(path.dirname(AGENT_LOG), { recursive: true });
      fs.writeFileSync(LAUNCH_AGENT_PLIST, launchAgentPlist(), { mode: 0o644 });
      await runCommand('/bin/launchctl', ['bootout', service]);
      await waitForLaunchAgent(false);
      await runCommand('/bin/launchctl', ['enable', service]);
      const boot = await runCommand('/bin/launchctl', ['bootstrap', domain, LAUNCH_AGENT_PLIST]);
      if (!boot.ok || !(await waitForLaunchAgent(true, 5))) {
        try { fs.unlinkSync(LAUNCH_AGENT_PLIST); } catch {}
        return { ok: false, error: 'Could not turn on Launch at login: ' + (boot.err || 'launchd did not load the login item.') };
      }
      return { ok: true };
    }
    try { fs.unlinkSync(LAUNCH_AGENT_PLIST); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    if (!scheduleLaunchAgentBootout()) return { ok: false, error: 'Could not turn off Launch at login.' };
    return { ok: true };
  } catch (e) {
    return { ok: false, error: 'Could not update Launch at login: ' + (e.message || e) };
  }
}

function newEndpointId() {
  config.epSeq = (config.epSeq || 0) + 1;
  return 'w' + config.epSeq;
}
const validAddress = (addr) => /^[a-zA-Z0-9.\-]+:\d{1,5}$/.test(String(addr || '').trim());

// ───────────────────────────── runtime state ─────────────────────────────

let rawDevices = [];
const serialMeta = new Map();       // serial -> { at, info }
const metaInflight = new Map();     // serial -> Promise
const bridges = new Map();          // endpointId -> { endpointId, host, port, server, procs }
const epRt = new Map();             // endpointId -> { miss, lastAttempt, sessionOnline, wasOffline, failLogged, lastFailAt, lookLogged }
const busy = new Map();             // key -> label
const logs = [];
const seenSerials = new Set();
const unauthLogged = new Set();
const cleanedSerials = new Set();
let adbVersion = '';
let adbFound = !!ADB;
let serverOk = true;
let serverError = '';
let ticking = false;
let lastRestartTry = 0;
let primed = false;

const diagnosisFacts = {
  serverOwner: { at: 0, listeners: [], error: '' },
  mdns: { at: 0, services: [], error: '' },
  reach: new Map(), // endpointId -> { at, host, port, reachable, pending }
};
let diagnosisRefreshRunning = false;
const epHeal = new Map(); // endpointId -> { plan, index, causes, causeTitle, hint, name, hintLogged, running, exhausted }

function rt(epId) {
  if (!epRt.has(epId)) epRt.set(epId, { miss: 0, lastAttempt: 0, sessionOnline: false, wasOffline: false, failLogged: false, lastFailAt: 0, lookLogged: false });
  return epRt.get(epId);
}
function setBusy(key, label) { busy.set(key, label); }
function clearBusy(key) { busy.delete(key); }

function log(level, text) {
  const last = logs[logs.length - 1];
  if (last && last.text === text && now() - last.t < 2500) return;
  logs.push({ t: now(), level, text });
  if (logs.length > 120) logs.shift();
  broadcastSoon();
}

// ───────────────────────────── history + stats ─────────────────────────────
// One JSON line per connection transition in history.jsonl, mirrored in memory for snapshot stats.

const HISTORY_KINDS = new Set(['drop', 'heal', 'fail', 'connect']);
const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;

function loadHistory() {
  try {
    return fs.readFileSync(HISTORY_FILE, 'utf8').split('\n').filter(Boolean).map((line) => {
      try {
        const row = JSON.parse(line);
        return { ts: Number(row.ts), entity: String(row.entity || 'unknown'), kind: String(row.kind || '') };
      } catch { return null; }
    }).filter((row) => row && Number.isFinite(row.ts) && row.entity && HISTORY_KINDS.has(row.kind));
  } catch { return []; }
}
const history = loadHistory();

function recordHistory(entity, kind) {
  if (!HISTORY_KINDS.has(kind)) return;
  const event = { ts: now(), entity: String(entity || 'unknown'), kind };
  history.push(event);
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.appendFileSync(HISTORY_FILE, JSON.stringify(event) + '\n');
  } catch { /* history is best-effort */ }
}

function computeStats(at = now()) {
  const from24 = at - DAY_MS;
  const from7d = at - WEEK_MS;
  const events = history.filter((e) => e.ts <= at).sort((a, b) => a.ts - b.ts);
  const series7d = Array(7).fill(0);
  let drops24h = 0, drops7d = 0, lastDrop = null, lastHeal = null;
  for (const e of events) {
    if (e.kind === 'drop') {
      if (e.ts >= from24) drops24h++;
      if (e.ts >= from7d) {
        drops7d++;
        const ageBucket = Math.min(6, Math.floor((at - e.ts) / DAY_MS));
        series7d[6 - ageBucket]++;
      }
      if (lastDrop === null || e.ts > lastDrop) lastDrop = e.ts;
    } else if (e.kind === 'heal' && (lastHeal === null || e.ts > lastHeal)) {
      lastHeal = e.ts;
    }
  }
  // Pair each drop with the next heal/connect for the same entity, then union the
  // offline intervals inside the 7-day window so simultaneous drops aren't double-counted.
  const open = new Map();
  const intervals = [];
  for (const e of events) {
    if (e.kind === 'drop') {
      if (!open.has(e.entity)) open.set(e.entity, e.ts);
    } else if (e.kind === 'heal' || e.kind === 'connect') {
      if (open.has(e.entity)) {
        const start = open.get(e.entity);
        open.delete(e.entity);
        if (e.ts > start) intervals.push([start, e.ts]);
      }
    }
  }
  for (const start of open.values()) if (at > start) intervals.push([start, at]);
  const clipped = intervals
    .map(([a, b]) => [Math.max(a, from7d), Math.min(b, at)])
    .filter(([a, b]) => b > a)
    .sort((a, b) => a[0] - b[0]);
  let downtime = 0, spanStart = null, spanEnd = null;
  for (const [a, b] of clipped) {
    if (spanStart === null) { spanStart = a; spanEnd = b; }
    else if (a <= spanEnd) spanEnd = Math.max(spanEnd, b);
    else { downtime += spanEnd - spanStart; spanStart = a; spanEnd = b; }
  }
  if (spanStart !== null) downtime += spanEnd - spanStart;
  const uptimePct7d = Math.round(Math.max(0, Math.min(100, 100 * (1 - downtime / WEEK_MS))) * 100) / 100;
  return { drops24h, drops7d, uptimePct7d, lastDrop, lastHeal, series7d };
}

// Friendly names for the phone pager: history stores entity ids, not display names.
function entityLabel(entity) {
  const raw = String(entity || '');
  if (raw.startsWith('usb:')) {
    const info = serialMeta.get(raw.slice(4))?.info;
    return nameFromInfo(info) || 'Phone';
  }
  if (raw.startsWith('ep:')) {
    const ep = config.endpoints[raw.slice(3)];
    return (ep && (ep.name || ep.host)) || 'Phone';
  }
  return raw || 'Phone';
}

function recentDrops(limit = 8) {
  return history
    .filter((e) => e.kind === 'drop')
    .sort((a, b) => b.ts - a.ts)
    .slice(0, limit)
    .map((e) => ({ ts: e.ts, entity: e.entity, name: entityLabel(e.entity) }));
}

// ───────────────────────────── notifications + webhooks ─────────────────────────────
// Banners and webhooks are best-effort: failures are logged once and never stop the app.
// Event keys keep duplicate banners/posts from firing for the same transition.

const NOTIFY_THROTTLE_MS = 5000;
const notifyLast = new Map();
let webhookLastError = '';

// A short ring of connection events for the phone app. The phone polls /m/state and turns
// unseen entries into Android notifications, so it still alerts while its screen is off.
const MOBILE_ALERTS_MAX = 30;
const mobileAlerts = [];
let mobileAlertSeq = 0;
function pushMobileAlert(kind, title, body) {
  mobileAlerts.push({
    id: ++mobileAlertSeq,
    ts: now(),
    kind: String(kind || 'info'),
    title: String(title || ''),
    body: String(body || ''),
  });
  if (mobileAlerts.length > MOBILE_ALERTS_MAX) mobileAlerts.splice(0, mobileAlerts.length - MOBILE_ALERTS_MAX);
  broadcastSoon();
}

function showMacNotification(title, body) {
  const apple = (s) => String(s ?? '').replace(/[\\"]/g, '\\$&').replace(/[\r\n]+/g, ' ').slice(0, 240);
  const script = `display notification "${apple(body)}" with title "${apple(title)}"`;
  try {
    execFile('/usr/bin/osascript', ['-e', script], { timeout: 5000 }, () => {});
  } catch { /* notifications are best-effort */ }
}

async function sendWebhook(url, title, body, { timeoutMs = 5000 } = {}) {
  const text = body ? `${title}: ${body}` : String(title || '');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const target = new URL(url);
    const isNtfy = /(^|\.)ntfy\.sh$/i.test(target.hostname);
    const topic = target.pathname.replace(/^\/+|\/+$/g, '');
    let res;
    if (isNtfy && topic) {
      // ntfy publishes JSON to the server root (or plain text to a topic URL).
      res = await fetch(`${target.origin}/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ topic, title: String(title || ''), message: text }),
        signal: controller.signal,
      });
    } else {
      res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
        signal: controller.signal,
      });
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return { ok: true };
  } catch (e) {
    const error = e?.name === 'AbortError' ? 'timed out' : (e?.message || 'failed');
    return { ok: false, error };
  } finally {
    clearTimeout(timer);
  }
}

function postWebhook(title, body) {
  const url = config.settings.webhookUrl;
  if (!url) return;
  sendWebhook(url, title, body).then((res) => {
    if (res.ok) { webhookLastError = ''; return; }
    const message = `Webhook failed: ${res.error}.`;
    if (webhookLastError !== message) {
      webhookLastError = message;
      log('warn', message);
    }
  }).catch(() => {});
}

function notify(title, body = '', key = `${title}\n${body}`, mobileKind = '') {
  const t = now();
  if (t - (notifyLast.get(key) || 0) < NOTIFY_THROTTLE_MS) return;
  notifyLast.set(key, t);
  if (notifyLast.size > 200) {
    for (const [k, at] of notifyLast) if (t - at > NOTIFY_THROTTLE_MS) notifyLast.delete(k);
  }
  if (mobileKind) pushMobileAlert(mobileKind, title, body);
  if (config.settings.notify) showMacNotification(title, body);
  postWebhook(title, body);
}

// ───────────────────────────── local TCP bridge ─────────────────────────────
// On newer macOS, adb's own network access to the LAN is often blocked ("No route to host")
// while system tools like /usr/bin/nc are allowed. So adb talks to a localhost bridge, and
// each bridge connection is carried to the phone by a small nc process.

function openBridge(ep) {
  return new Promise((resolve, reject) => {
    const b = { endpointId: ep.id, host: ep.host, port: 0, server: null, procs: new Set() };
    const srv = net.createServer((socket) => {
      socket.on('error', () => {});
      let child;
      try {
        child = spawn('/usr/bin/nc', ['-G', '5', ep.host, String(ep.port)], { stdio: ['pipe', 'pipe', 'ignore'] });
      } catch { socket.destroy(); return; }
      b.procs.add(child);
      socket.pipe(child.stdin);
      child.stdout.pipe(socket);
      child.stdin.on('error', () => {});
      let ended = false;
      const end = () => {
        if (ended) return; ended = true;
        b.procs.delete(child);
        try { socket.destroy(); } catch {}
        try { child.kill(); } catch {}
      };
      child.on('error', end);
      child.on('close', end);
      socket.on('close', end);
    });
    b.server = srv;
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      b.port = srv.address().port;
      bridges.set(ep.id, b);
      resolve(b);
    });
  });
}
function closeBridge(epId) {
  const b = bridges.get(epId);
  if (!b) return;
  bridges.delete(epId);
  for (const p of b.procs) { try { p.kill(); } catch {} }
  try { b.server.close(); } catch {}
}
async function ensureBridge(ep) {
  const existing = bridges.get(ep.id);
  if (existing && existing.host === ep.host) return existing;
  if (existing) closeBridge(ep.id);
  return openBridge(ep);
}
function ownedSerials(ep) {
  const out = [`${ep.host}:${ep.port}`];
  const b = bridges.get(ep.id);
  if (b) out.push(`127.0.0.1:${b.port}`);
  return out;
}

// ───────────────────────────── metadata ─────────────────────────────

const META_SH = [
  'echo @@A', 'settings get secure android_id',
  'echo @@M', 'getprop ro.product.manufacturer', 'getprop ro.product.brand', 'getprop ro.product.model', 'getprop ro.product.marketname',
  'echo @@V', 'getprop ro.build.version.release', 'getprop ro.build.version.sdk',
  'echo @@B', 'dumpsys battery | grep -E "level:|status:|AC powered:|USB powered:"',
  'echo @@I', 'ip -f inet addr show wlan0 2>/dev/null | grep "inet "',
].join('; ');

function parseSections(out) {
  const sec = {};
  let cur = null;
  for (const line of out.split('\n')) {
    const m = /^@@([A-Z]+)\s*$/.exec(line.trim());
    if (m) { cur = m[1]; sec[cur] = []; } else if (cur) sec[cur].push(line);
  }
  return sec;
}
const STATUS_TEXT = { 1: 'Unknown', 2: 'Charging', 3: 'On battery', 4: 'Not charging', 5: 'Full' };

async function fetchInfo(serial, { maxAge = 0 } = {}) {
  const hit = serialMeta.get(serial);
  if (hit && maxAge && now() - hit.at < maxAge) return hit.info;
  if (metaInflight.has(serial)) return metaInflight.get(serial);
  const p = (async () => {
    const r = await adb(['-s', serial, 'shell', META_SH], 7000);
    if (!r.ok || !r.out.includes('@@M')) return hit?.info || null;
    const sec = parseSections(r.out);
    const m = (sec.M || []).map((s) => s.trim());
    const v = (sec.V || []).map((s) => s.trim());
    const b = (sec.B || []).join('\n');
    const num = (re) => { const x = re.exec(b); return x ? Number(x[1]) : null; };
    const bool = (re) => { const x = re.exec(b); return x ? /true/i.test(x[1]) : false; };
    const level = num(/level:\s*(\d+)/);
    const status = num(/^\s*status:\s*(\d+)/m);
    const ipM = /inet (\d+\.\d+\.\d+\.\d+)/.exec((sec.I || []).join('\n'));
    const aid = (sec.A || []).join('').trim();
    const info = {
      androidId: /^[0-9a-f]{8,}$/i.test(aid) ? aid : null,
      manufacturer: m[0] || '', brand: m[1] || '', model: m[2] || '', marketName: m[3] || '',
      android: v[0] || '', sdk: v[1] || '',
      ip: ipM ? ipM[1] : null,
      battery: level != null ? { level, status, statusText: STATUS_TEXT[status] || 'Unknown', charging: status === 2, full: status === 5 } : null,
    };
    serialMeta.set(serial, { at: now(), info });
    broadcastSoon();
    return info;
  })().catch(() => hit?.info || null).finally(() => metaInflight.delete(serial));
  metaInflight.set(serial, p);
  return p;
}
function refreshDueMeta() {
  for (const d of rawDevices) {
    if (d.state !== 'device') continue;
    const m = serialMeta.get(d.serial);
    if (m && now() - m.at < 15000) continue;
    if (metaInflight.has(d.serial)) continue;
    fetchInfo(d.serial);
  }
}

// ───────────────────────────── entities ─────────────────────────────

function nameFromInfo(info) {
  if (!info) return '';
  if (info.marketName) return info.marketName;
  if (!info.model) return '';
  const brand = info.brand || '';
  if (brand && !info.model.toUpperCase().startsWith(brand.toUpperCase())) return `${brand} ${info.model}`;
  return info.model;
}

function buildEntities() {
  const map = new Map();
  const ensure = (id, seed = {}) => {
    if (!map.has(id)) map.set(id, {
      id, kind: 'phone', name: '', model: '', brand: '', android: '', androidId: null, ip: null, battery: null,
      wired: null, endpoint: null, network: [], adHoc: null, online: false, status: 'offline', busy: null, canWireless: false,
    });
    const e = map.get(id);
    Object.assign(e, seed);
    return e;
  };
  const applyInfo = (e, info) => {
    if (!info) return;
    if (info.androidId && !e.androidId) e.androidId = info.androidId;
    const n = nameFromInfo(info);
    if (n) e.name = n;
    e.model = info.model || e.model;
    e.brand = info.brand || info.manufacturer || e.brand;
    e.android = info.android || e.android;
    if (info.ip) e.ip = info.ip;
    if (info.battery) e.battery = info.battery;
  };

  // 1. Wired devices and emulators
  for (const d of rawDevices) {
    if (isNetworkSerial(d.serial)) continue;
    const isEmu = d.serial.startsWith('emulator-') || /sdk_gphone|emulator|Android SDK built/i.test(d.attrs.model || '');
    const info = serialMeta.get(d.serial)?.info;
    const id = isEmu ? 'emu:' + d.serial : info?.androidId ? 'dev:' + info.androidId : 'usb:' + d.serial;
    const e = ensure(id, { kind: isEmu ? 'emulator' : 'phone' });
    e.wired = { serial: d.serial, state: d.state };
    if (isEmu) {
      if (!e.name) e.name = 'Android emulator';
      e.model = d.attrs.model || 'Android emulator';
      e.android = e.android || '';
    } else applyInfo(e, info);
  }

  // 2. Saved Wi-Fi endpoints (enabled or not)
  for (const ep of Object.values(config.endpoints)) {
    const liveBridge = bridges.get(ep.id);
    const bridgeSerial = liveBridge ? `127.0.0.1:${liveBridge.port}` : null;
    const directSerial = `${ep.host}:${ep.port}`;
    const netDevs = rawDevices.filter((d) => isNetworkSerial(d.serial) && (d.serial === directSerial || (bridgeSerial && d.serial === bridgeSerial)));
    const active = netDevs.find((d) => d.state === 'device') || netDevs.find((d) => d.state === 'unauthorized') || netDevs.find((d) => d.state === 'offline') || null;
    const activeInfo = active && active.state === 'device' ? serialMeta.get(active.serial)?.info : null;
    let id = ep.androidId ? 'dev:' + ep.androidId : null;
    if (!id) {
      const foundAid = activeInfo?.androidId;
      if (foundAid) { ep.androidId = foundAid; id = 'dev:' + foundAid; saveConfig(); }
    }
    if (!id) {
      // Match a wired phone that shares the same Wi-Fi address (and has no endpoint yet)
      const candidates = [...map.values()].filter((e) => e.kind === 'phone' && e.wired && e.ip === ep.host && (!e.endpoint || e.endpoint.id === ep.id));
      const target = candidates.length ? candidates[0] : null;
      if (target) {
        id = target.id;
        if (target.androidId) { ep.androidId = target.androidId; saveConfig(); }
      }
    }
    if (!id) id = 'ep:' + ep.id;
    const e = ensure(id, { kind: 'phone' });
    if (!e.name && ep.name) e.name = ep.name;
    e.endpoint = {
      id: ep.id, host: ep.host, port: ep.port, enabled: !!ep.enabled, mode: ep.mode || null,
      state: active ? active.state : 'disconnected',
      serial: active ? active.serial : null,
      via: active ? (active.serial === bridgeSerial ? 'bridge' : 'direct') : null,
    };
    if (activeInfo) applyInfo(e, activeInfo);
  }

  // 3. Wi-Fi devices connected outside the app (e.g. manually with adb connect)
  for (const d of rawDevices) {
    if (!isNetworkSerial(d.serial) || isLoopbackSerial(d.serial)) continue;
    const owned = Object.values(config.endpoints).some((ep) => d.serial === `${ep.host}:${ep.port}`);
    if (owned) continue;
    const info = serialMeta.get(d.serial)?.info;
    const id = info?.androidId ? 'dev:' + info.androidId : 'net:' + d.serial;
    const e = ensure(id, { kind: 'phone' });
    if (e.adHoc) continue;
    e.adHoc = { serial: d.serial, state: d.state };
    e.network.push({ serial: d.serial, state: d.state, endpointId: null });
    applyInfo(e, info);
  }

  // 4. Derived fields
  const entities = [...map.values()];
  for (const e of entities) {
    if (!e.name) e.name = e.kind === 'emulator' ? 'Android emulator' : (e.wired ? 'Android phone' : 'Saved phone');
    const netStates = [e.endpoint?.state, ...(e.network || []).map((n) => n.state), e.adHoc?.state].filter(Boolean);
    const wiredState = e.wired?.state || null;
    const wiredOk = wiredState === 'device';
    const netOk = netStates.includes('device');
    const anyUnauth = wiredState === 'unauthorized' || netStates.includes('unauthorized');
    const anyOffline = wiredState === 'offline' || netStates.includes('offline');
    e.online = wiredOk || netOk;
    e.wifiConnected = netOk;
    const busyKeys = [e.id, e.endpoint && 'ep:' + e.endpoint.id, e.wired && 'usb:' + e.wired.serial, e.wired && 'net:' + e.wired.serial,
      e.adHoc && 'net:' + e.adHoc.serial, ...(e.network || []).map((n) => 'net:' + n.serial)].filter(Boolean);
    e.busy = busyKeys.map((k) => busy.get(k)).find(Boolean) || null;
    e.status = e.online ? 'online' : anyUnauth ? 'unauthorized' : e.busy ? 'searching' : (e.endpoint?.enabled) ? 'searching' : anyOffline ? 'offline' : 'offline';
    e.canWireless = e.kind === 'phone' && !!(e.wired || e.endpoint || e.adHoc);
    e.wirelessOn = !!(e.endpoint?.enabled || (e.adHoc && e.adHoc.state === 'device'));
    e.saved = !e.online && !e.wired;
    delete e.adHoc; // raw info folded into network/status
  }
  entities.sort((a, b) => {
    if (a.online !== b.online) return a.online ? -1 : 1;
    if (!!a.wired !== !!b.wired) return a.wired ? -1 : 1;
    if (a.kind !== b.kind) return a.kind === 'phone' ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
  return entities;
}

function findEntity(entityId) {
  return buildEntities().find((e) => e.id === entityId) || null;
}

// ───────────────────────────── diagnosis ─────────────────────────────
// Diagnosis combines live state with a few slow background probes (lsof, mdns,
// TCP reachability). snapshot() stays synchronous and reads the cached facts.

function parseMdnsServices(out) {
  const services = [];
  for (const raw of String(out || '').split('\n')) {
    const line = raw.trim();
    if (!line || /^List of discovered/i.test(line)) continue;
    const parts = line.split(/\s+/);
    const endpoint = parts.pop();
    const m = /^(.+):(\d+)$/.exec(endpoint || '');
    if (!m) continue;
    const instance = parts.join(' ');
    let type = null;
    if (/_adb-tls-pairing\._tcp/i.test(instance)) type = 'pairing';
    else if (/_adb-tls-connect\._tcp/i.test(instance)) type = 'connect';
    else continue;
    const port = Number(m[2]);
    if (!(port > 0 && port < 65536)) continue;
    services.push({ type, instance, host: m[1], port });
  }
  return services;
}

function parseLsofListeners(out) {
  const listeners = [];
  const seen = new Set();
  for (const line of String(out || '').split('\n')) {
    const t = line.trim();
    if (!t || /^COMMAND\s+PID\b/.test(t)) continue;
    const m = /^(\S+)\s+(\d+)\s+/.exec(t);
    if (!m) continue;
    const pid = Number(m[2]);
    if (!pid || seen.has(pid)) continue;
    seen.add(pid);
    listeners.push({ command: m[1], pid });
  }
  return listeners;
}

function isAdbCommand(command) {
  const name = String(command || '').trim();
  return /^adb(\b|$)/i.test(name) || /(^|\/)adb$/i.test(name);
}

function tcpReachable(host, port, timeoutMs = 1200) {
  return new Promise((resolve) => {
    let done = false;
    let timer = null;
    const socket = net.connect({ host, port });
    const finish = (ok) => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      socket.removeAllListeners();
      socket.on('error', () => {});
      try { socket.destroy(); } catch {}
      resolve(ok);
    };
    timer = setTimeout(() => finish(false), timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
  });
}

async function refreshMdnsFactsNow() {
  if (!adbFound || !serverOk) {
    diagnosisFacts.mdns = { at: now(), services: [], error: '' };
    return [];
  }
  const r = await adb(['mdns', 'services'], 5000);
  if (!r.ok) {
    diagnosisFacts.mdns = { at: now(), services: [], error: r.err || 'mdns lookup failed' };
    return [];
  }
  const services = parseMdnsServices(r.out);
  diagnosisFacts.mdns = { at: now(), services, error: '' };
  return services;
}

async function refreshDiagnosisFacts() {
  if (diagnosisRefreshRunning) return;
  diagnosisRefreshRunning = true;
  try {
    const tasks = [];
    const t = now();

    if (t - diagnosisFacts.serverOwner.at > 12000) {
      diagnosisFacts.serverOwner.at = t;
      tasks.push((async () => {
        const r = await runCommand('/usr/sbin/lsof', ['-nP', '-iTCP:5037', '-sTCP:LISTEN'], 3000);
        if (!r.ok && r.code !== 1) {
          diagnosisFacts.serverOwner = { at: now(), listeners: [], error: r.err || 'lsof failed' };
          return;
        }
        diagnosisFacts.serverOwner = { at: now(), listeners: parseLsofListeners(r.out), error: '' };
      })());
    }

    if (!adbFound || !serverOk) {
      if (t - diagnosisFacts.mdns.at > 8000) diagnosisFacts.mdns = { at: t, services: [], error: '' };
    } else if (t - diagnosisFacts.mdns.at > 8000) {
      diagnosisFacts.mdns.at = t;
      tasks.push(refreshMdnsFactsNow());
    }

    for (const ep of Object.values(config.endpoints)) {
      const prev = diagnosisFacts.reach.get(ep.id);
      const sameTarget = prev && prev.host === ep.host && prev.port === ep.port;
      if (sameTarget && (prev.pending || t - prev.at < 6000)) continue;
      diagnosisFacts.reach.set(ep.id, {
        at: prev?.at || 0,
        host: ep.host,
        port: ep.port,
        reachable: sameTarget ? prev.reachable : null,
        pending: true,
      });
      tasks.push((async () => {
        const ok = await tcpReachable(ep.host, ep.port, 1200);
        diagnosisFacts.reach.set(ep.id, { at: now(), host: ep.host, port: ep.port, reachable: ok, pending: false });
      })());
    }
    for (const id of [...diagnosisFacts.reach.keys()]) {
      if (!config.endpoints[id]) diagnosisFacts.reach.delete(id);
    }

    await Promise.all(tasks);
  } finally {
    diagnosisRefreshRunning = false;
  }
}

const diagCause = (code, severity, title, detail) => ({ code, severity, title, detail });

function diagnoseGlobal(entities) {
  const causes = [];
  if (!adbFound) {
    causes.push(diagCause('adb-missing', 'error', 'ADB isn’t installed',
      'ADB Anchor couldn’t find adb on this Mac. Install Android platform-tools or set ADB_PATH, then reopen the app.'));
  }
  const owner = diagnosisFacts.serverOwner;
  const foreign = owner.listeners.filter((l) => !isAdbCommand(l.command));
  if (foreign.length) {
    const who = foreign.map((l) => `${l.command} (PID ${l.pid})`).join(', ');
    causes.push(diagCause('adb-port-conflict', 'error', 'Another program is using the ADB port',
      `Port 5037 is owned by ${who} instead of adb. Quit that program, then restart ADB.`));
  }
  if (adbFound && !serverOk) {
    causes.push(diagCause('adb-server-down', 'error', 'The ADB server isn’t responding',
      'ADB Anchor is trying to restart it. You can also press Restart ADB.'));
  }
  if (adbFound && serverOk && !entities.some((e) => e.online)) {
    causes.push(diagCause('no-devices', 'warn', 'No phone is connected',
      'Plug your phone in with USB or turn on wireless debugging and make sure it is on the same Wi-Fi as this Mac.'));
  }
  return {
    ok: causes.length === 0,
    causes,
    adb: {
      found: adbFound,
      version: adbVersion,
      serverOk,
      error: serverError,
      serverOwner: owner.listeners.length ? owner.listeners[0] : null,
      serverListeners: owner.listeners,
      ownerCheckedAt: owner.at || null,
      ownerError: owner.error || '',
    },
    mdns: {
      checkedAt: diagnosisFacts.mdns.at || null,
      error: diagnosisFacts.mdns.error || '',
      services: diagnosisFacts.mdns.services.map((s) => ({ ...s })),
    },
  };
}

function diagnoseDevice(e, mdnsServices) {
  const causes = [];
  const push = (code, severity, title, detail) => {
    if (!causes.some((c) => c.code === code)) causes.push(diagCause(code, severity, title, detail));
  };
  const wiredState = e.wired?.state || null;
  const ep = e.endpoint || null;
  const epConfig = ep ? config.endpoints[ep.id] : null;
  const netStates = [ep?.state, ...(e.network || []).map((n) => n.state)].filter(Boolean);
  const anyUnauth = wiredState === 'unauthorized' || netStates.includes('unauthorized');
  const anyOffline = wiredState === 'offline' || netStates.includes('offline');
  const fail = ep ? rt(ep.id) : null;
  const reach = ep ? diagnosisFacts.reach.get(ep.id) : null;
  const reachable = reach && ep && reach.host === ep.host && reach.port === ep.port ? reach.reachable : null;
  const connectFailed = !!(fail && (fail.failLogged || (fail.lastFailAt && now() - fail.lastFailAt < 10 * 60 * 1000)));

  if (anyUnauth) {
    push('unauthorized', 'warn', 'Waiting for you to tap Allow',
      'Unlock the phone and tap “Allow” on the USB debugging prompt. If you don’t see it, unplug the cable and plug it back in.');
  }
  if (anyOffline) {
    push('device-offline', 'warn', 'ADB sees the phone but it is offline',
      'Reconnect the cable or restart ADB, then try again.');
  }

  if (ep && epConfig) {
    if (e.ip && ep.host && e.ip !== ep.host) {
      push('ip-changed', 'warn', 'The phone’s Wi-Fi address changed',
        `The phone is now at ${e.ip}, but ADB Anchor has ${ep.host} saved. Reconnect or forget the old Wi-Fi link.`);
    }
    const connectServices = mdnsServices.filter((s) => s.type === 'connect' && s.host === ep.host);
    const newPort = connectServices.find((s) => s.port !== ep.port);
    if (ep.enabled && ep.state !== 'device' && newPort) {
      push('port-changed', 'warn', 'The wireless debugging port changed',
        `The phone is advertising port ${newPort.port}, but ADB Anchor has port ${ep.port} saved. Use the new address shown on the phone’s Wireless debugging screen.`);
    }
    const pairing = mdnsServices.filter((s) => s.type === 'pairing' && s.host === ep.host);
    if (ep.enabled && ep.state !== 'device' && pairing.length && (connectFailed || reachable === false)) {
      push('pairing-lost', 'warn', 'Pairing looks lost',
        'The phone is offering a new pairing code, but this Mac can’t connect. Open Wireless debugging on the phone and pair it again with ADB Anchor.');
    }
    if (ep.enabled && ep.state !== 'device' && reachable === false
      && !causes.some((c) => ['port-changed', 'pairing-lost', 'ip-changed'].includes(c.code))) {
      push('endpoint-unreachable', 'warn', 'Can’t reach the phone over Wi-Fi',
        `Nothing answered at ${ep.host}:${ep.port}. Make sure the phone is on the same Wi-Fi and wireless debugging is still on.`);
    }
    if (ep.enabled && ep.state !== 'device' && reachable === true && connectFailed
      && !causes.some((c) => c.code === 'pairing-lost')) {
      push('connect-failed', 'warn', 'The phone answered but ADB couldn’t connect',
        'The phone is reachable, but ADB didn’t finish connecting. Check the phone’s Wireless debugging screen or press Reconnect.');
    }
  }

  if (!e.online && !causes.length) {
    if (ep && epConfig) {
      if (!ep.enabled) {
        push('not-connected', 'warn', 'This phone isn’t connected',
          'It is saved for Wi-Fi, but Wi-Fi is turned off. Plug it in with USB or turn Wi-Fi on.');
      } else {
        push('not-connected', 'warn', 'This phone isn’t connected',
          `ADB Anchor is still looking for the phone at ${ep.host}:${ep.port}. Make sure the phone is on the same Wi-Fi and wireless debugging is still on.`);
      }
    } else {
      push('not-connected', 'warn', 'This device isn’t connected',
        'Plug the phone in with USB or turn on wireless debugging to connect it again.');
    }
  }

  const reachInfo = ep ? (() => {
    const r = diagnosisFacts.reach.get(ep.id);
    const current = r && r.host === ep.host && r.port === ep.port ? r : null;
    return { checkedAt: current?.at || null, reachable: current ? current.reachable : null };
  })() : null;

  return { ok: causes.length === 0, causes, endpoint: reachInfo };
}

function diagnose(entities = buildEntities()) {
  const mdnsServices = adbFound && serverOk ? diagnosisFacts.mdns.services : [];
  const global = diagnoseGlobal(entities);
  const devices = {};
  for (const e of entities) devices[e.id] = diagnoseDevice(e, mdnsServices);
  return {
    ok: global.ok && Object.values(devices).every((d) => d.ok),
    global,
    devices,
  };
}

function healPlanFor(causes = []) {
  const codes = new Set(causes.map((c) => c.code));
  let plan = ['reconnect', 'restartAdb', 'refreshMdns', 'rePairHint'];
  if (codes.has('adb-missing') || codes.has('unauthorized')) plan = ['rePairHint'];
  else if (codes.has('pairing-lost')) plan = ['refreshMdns', 'rePairHint'];
  else if (codes.has('port-changed') || codes.has('ip-changed')) plan = ['reconnect', 'refreshMdns', 'rePairHint'];
  else if (codes.has('adb-server-down')) plan = ['restartAdb', 'refreshMdns', 'rePairHint'];
  else if (codes.has('endpoint-unreachable')) plan = ['reconnect', 'refreshMdns', 'rePairHint'];
  return plan;
}

function healHintFor(causes = []) {
  const codes = new Set(causes.map((c) => c.code));
  if (codes.has('adb-missing')) return 'install Android platform-tools (adb) on this Mac';
  if (codes.has('unauthorized')) return 'unlock the phone and tap Allow on the USB debugging prompt';
  if (codes.has('pairing-lost')) return 'open Wireless debugging on the phone and pair it again with ADB Anchor';
  if (codes.has('port-changed')) return 'open Wireless debugging on the phone and connect with its new IP and port';
  if (codes.has('ip-changed')) return 'reconnect with the phone’s new Wi-Fi address (or turn Wi-Fi off and on again)';
  if (codes.has('endpoint-unreachable')) return 'make sure the phone is on the same Wi-Fi with wireless debugging on';
  if (codes.has('adb-server-down')) return 'restart ADB from the menu bar or the app';
  return 'open Wireless debugging on the phone and pair it again with ADB Anchor';
}

function causeTitleFor(causes = [], fallback = 'Connection dropped') {
  const c = causes.find((x) => x.severity === 'error') || causes[0];
  return c?.title || fallback;
}

// ───────────────────────────── connecting ─────────────────────────────

async function waitForDevice(serial, ms) {
  const end = now() + ms;
  let state = null;
  while (now() < end) {
    const r = await adb(['devices'], 4000);
    const d = parseDevices(r.out).find((x) => x.serial === serial);
    state = d ? d.state : null;
    if (state === 'device' || state === 'unauthorized') return state;
    await sleep(300);
  }
  return state || 'missing';
}

async function connectEndpoint(epId, { auto = false } = {}) {
  const ep = config.endpoints[epId];
  if (!ep) return { ok: false, error: 'Unknown Wi-Fi network.' };
  if (!adbFound) return { ok: false, error: 'adb was not found on this Mac.' };
  const r = rt(epId);
  setBusy('ep:' + epId, auto ? 'Reconnecting' : 'Connecting');
  broadcastSoon();
  try {
    // 1. Direct connection (works when macOS lets adb use the local network)
    if (ep.mode !== 'bridge') {
      const serial = `${ep.host}:${ep.port}`;
      if (rawDevices.some((d) => d.serial === serial && d.state !== 'device')) await adb(['disconnect', serial], 3000);
      await adb(['connect', serial], 6000);
      const v = await waitForDevice(serial, ep.mode === 'direct' ? 2500 : 1300);
      if (v === 'device' || v === 'unauthorized') {
        ep.mode = 'direct'; ep.lastSeen = now();
        await announceConnected(ep, r);
        return { ok: true };
      }
      await adb(['disconnect', serial], 3000);
    }
    // 2. Local bridge (works even when adb itself is blocked from the LAN)
    let b;
    try { b = await ensureBridge(ep); } catch { return { ok: false, error: 'Could not start the local network bridge.' }; }
    const serial = `127.0.0.1:${b.port}`;
    if (rawDevices.some((d) => d.serial === serial && d.state !== 'device')) await adb(['disconnect', serial], 3000);
    await adb(['connect', serial], 6000);
    const v = await waitForDevice(serial, 3500);
    if (v === 'device' || v === 'unauthorized') {
      ep.mode = 'bridge'; ep.lastSeen = now();
      await announceConnected(ep, r);
      return { ok: true };
    }
    await adb(['disconnect', serial], 3000);
    if (!r.failLogged) {
      r.failLogged = true;
      r.lastFailAt = now();
      recordHistory(`ep:${ep.id}`, 'fail');
      log('warn', `Couldn't reach ${ep.name || ep.host} at ${ep.host}:${ep.port}. Is the phone on the same Wi-Fi with wireless debugging on?`);
      notify('Phone unreachable', `Couldn't reach ${ep.name || ep.host} at ${ep.host}:${ep.port}.`, `fail:wifi:${ep.id}`, 'fail');
    }
    return { ok: false, error: `Couldn't reach the phone at ${ep.host}:${ep.port}. Make sure it's on the same Wi-Fi and wireless debugging is still on.` };
  } finally {
    clearBusy('ep:' + epId);
    saveConfig();
    broadcastSoon();
  }
}

async function announceConnected(ep, r) {
  ep.lastSeen = now();
  saveConfig();
  refreshDueMeta();
  if (r.wasOffline) {
    recordHistory(`ep:${ep.id}`, 'heal');
    log('ok', `Wi-Fi back online — ${ep.name || ep.host}`);
    notify('Phone healed', `${ep.name || ep.host} is back online over Wi-Fi.`, `heal:wifi:${ep.id}`, 'heal');
  } else {
    recordHistory(`ep:${ep.id}`, 'connect');
    log('ok', `Wi-Fi connected — ${ep.name || ep.host} (${ep.host}:${ep.port})`);
    notify('Phone connected', `${ep.name || ep.host} connected over Wi-Fi.`, `connect:wifi:${ep.id}`, 'connect');
  }
  r.wasOffline = false;
  r.failLogged = false;
  r.lastFailAt = 0;
  r.lookLogged = false;
  r.miss = 0;
  epHeal.delete(ep.id);
}

// ───────────────────────────── actions ─────────────────────────────

async function switchToTcpip(usbSerial, port) {
  const tp = await adb(['-s', usbSerial, 'shell', 'getprop', 'service.adb.tcp.port'], 5000);
  if (tp.ok && tp.out.trim() === String(port)) return { ok: true };
  const t = await adb(['-s', usbSerial, 'tcpip', String(port)], 10000);
  if (!t.ok) {
    const msg = (t.err || t.out || '').trim();
    if (/not found|no devices|offline/i.test(msg)) return { ok: false, error: 'The USB connection dropped. Reconnect the cable and try again.' };
    if (/unauthorized/i.test(msg)) return { ok: false, error: 'Unlock your phone and tap "Allow" on the USB debugging prompt.' };
    return { ok: false, error: msg || 'The phone refused to switch to Wi-Fi mode.' };
  }
  await sleep(1200);
  return { ok: true };
}

async function wirelessOn(entityId) {
  if (!adbFound) return { ok: false, error: 'adb was not found on this Mac.' };
  let ent = findEntity(entityId);
  if (!ent) return { ok: false, error: 'That device is no longer here.' };
  if (ent.kind !== 'phone') return { ok: false, error: 'Wi-Fi mode is only available for phones, not emulators.' };
  let ep = ent.endpoint ? config.endpoints[ent.endpoint.id] : null;
  const usbSerial = ent.wired?.state === 'device' ? ent.wired.serial : null;

  if (usbSerial) { await fetchInfo(usbSerial, { maxAge: 4000 }); ent = findEntity(entityId) || ent; }

  if (!ep) {
    if (!usbSerial) return { ok: false, error: 'Connect the phone with a USB cable once to turn Wi-Fi on. After that, Wi-Fi can be toggled without the cable.' };
    const info = serialMeta.get(usbSerial)?.info || {};
    const ip = info.ip || ent.ip;
    if (!ip) return { ok: false, error: "Couldn't find the phone's Wi-Fi address. Make sure the phone's Wi-Fi is on, then try again." };
    const port = 5555;
    setBusy('usb:' + usbSerial, 'Turning Wi-Fi on');
    broadcastSoon();
    try {
      const t = await switchToTcpip(usbSerial, port);
      if (!t.ok) return t;
    } finally { clearBusy('usb:' + usbSerial); broadcastSoon(); }
    ep = {
      id: newEndpointId(), host: ip, port, enabled: true, mode: null,
      name: nameFromInfo(info) || ent.name, androidId: info.androidId || ent.androidId || null,
      createdAt: now(), lastSeen: null,
    };
    config.endpoints[ep.id] = ep;
    saveConfig();
    log('info', `Wi-Fi mode is on for ${ep.name}. Connecting…`);
  } else {
    // Refresh host/port settings that may have changed while the phone was plugged in
    if (usbSerial) {
      const ip = serialMeta.get(usbSerial)?.info?.ip;
      if (ip && ip !== ep.host) {
        ep.host = ip; ep.mode = null;
        closeBridge(ep.id);
      }
      if (ep.port === 5555) {
        const tp = await adb(['-s', usbSerial, 'shell', 'getprop', 'service.adb.tcp.port'], 5000);
        if (tp.ok && tp.out.trim() !== '5555') {
          setBusy('usb:' + usbSerial, 'Turning Wi-Fi on');
          broadcastSoon();
          const t = await switchToTcpip(usbSerial, 5555);
          clearBusy('usb:' + usbSerial);
          if (!t.ok) return t;
        }
      }
      const info = serialMeta.get(usbSerial)?.info;
      if (info?.androidId && !ep.androidId) ep.androidId = info.androidId;
    }
    ep.enabled = true;
    ep.lastSeen = ep.lastSeen || null;
    saveConfig();
  }

  const r = rt(ep.id);
  r.wasOffline = false;
  const res = await connectEndpoint(ep.id, { auto: false });
  if (!res.ok) {
    ep.enabled = false;
    saveConfig();
    log('error', `Couldn't turn on Wi-Fi for ${ep.name || ep.host}. ${res.error || ''}`.trim());
    return res;
  }
  notify('Wi-Fi on', `Wi-Fi is on for ${ep.name || ep.host}.`, `wifi:on:${ep.id}`);
  return { ok: true, message: `Wi-Fi is on for ${ep.name || ep.host}. You can unplug the cable if you like.` };
}

async function wirelessOff(entityId) {
  const ent = findEntity(entityId);
  if (!ent) return { ok: false, error: 'That device is no longer here.' };
  const ep = ent.endpoint ? config.endpoints[ent.endpoint.id] : null;
  const name = ent.name;
  if (ep) {
    setBusy('ep:' + ep.id, 'Turning Wi-Fi off');
    broadcastSoon();
    try {
      ep.enabled = false;
      saveConfig();
      for (const s of ownedSerials(ep)) await adb(['disconnect', s], 4000);
      // Make sure the phone's adbd isn't left waiting on a half-open session
      const b = bridges.get(ep.id);
      if (b) await sleep(120);
      closeBridge(ep.id);
      const r = rt(ep.id);
      r.miss = 0; r.wasOffline = false; r.failLogged = false; r.lastFailAt = 0; r.lookLogged = false; r.sessionOnline = false;
      epHeal.delete(ep.id);
      // If the USB cable is attached, make sure the phone stops advertising TCP mode after a while? Keep tcpip mode:
      // it's harmless and makes switching back on faster.
    } finally { clearBusy('ep:' + ep.id); broadcastSoon(); }
  }
  if (ent.adHoc) await adb(['disconnect', ent.adHoc.serial], 4000);
  for (const n of ent.network || []) if (!ep || n.endpointId !== ep.id) await adb(['disconnect', n.serial], 4000);
  log('info', `Wi-Fi turned off for ${name}`);
  notify('Wi-Fi off', `Wi-Fi is off for ${name}.`, `wifi:off:${ep?.id || entityId}`);
  saveConfig();
  return { ok: true, message: `Wi-Fi is off for ${name}.` };
}

async function reconnectEntity(entityId) {
  const ent = findEntity(entityId);
  if (!ent) return { ok: false, error: 'That device is no longer here.' };
  let did = false;
  if (ent.wired && ent.wired.state !== 'device') {
    await adb(['-s', ent.wired.serial, 'reconnect'], 5000);
    did = true;
  }
  if (ent.adHoc) {
    await adb(['disconnect', ent.adHoc.serial], 3000);
    await adb(['connect', ent.adHoc.serial], 5000);
    did = true;
  }
  if (ent.endpoint) {
    const ep = config.endpoints[ent.endpoint.id];
    if (ep && ep.enabled) {
      setBusy('ep:' + ep.id, 'Reconnecting');
      broadcastSoon();
      try {
        for (const s of ownedSerials(ep)) if (rawDevices.some((d) => d.serial === s)) await adb(['disconnect', s], 3000);
      } finally { clearBusy('ep:' + ep.id); }
      const res = await connectEndpoint(ep.id, { auto: false });
      if (!res.ok) return res;
      did = true;
    }
  }
  if (!did) {
    // Wired device that's already fine: kick the connection anyway
    if (ent.wired) await adb(['-s', ent.wired.serial, 'reconnect'], 5000);
    else return { ok: false, error: 'Turn on Wi-Fi first, then reconnect.' };
  }
  for (const s of [ent.wired?.serial, ent.endpoint?.serial, ent.adHoc?.serial].filter(Boolean)) fetchInfo(s, { maxAge: 0 });
  log('info', `Reconnecting ${ent.name}…`);
  return { ok: true };
}

async function restartAdb() {
  log('info', 'Restarting the ADB server…');
  for (const key of [...busy.keys()]) clearBusy(key);
  await adb(['kill-server'], 6000);
  await sleep(300);
  const s = await adb(['start-server'], 10000);
  if (!s.ok) {
    serverOk = false; serverError = s.err || 'Could not start adb';
    log('error', 'Could not start the ADB server. ' + serverError);
    return { ok: false, error: serverError };
  }
  for (const b of [...bridges.keys()]) closeBridge(b);
  for (const ep of Object.values(config.endpoints)) {
    const r = rt(ep.id); r.miss = 0; r.wasOffline = false; r.failLogged = false; r.lastFailAt = 0; r.lookLogged = false;
  }
  rawDevices = [];
  serverOk = true; serverError = '';
  await sleep(500);
  const t = await tick(true);
  saveConfig();
  return { ok: true, message: 'ADB server restarted.', needsReconnect: t };
}

async function pairDevice(address, code) {
  address = String(address || '').trim();
  code = String(code || '').trim();
  if (!validAddress(address)) return { ok: false, error: 'Enter the address exactly as shown on your phone, like 192.168.1.4:37123' };
  if (!/^\d{6}$/.test(code)) return { ok: false, error: 'The pairing code is the 6-digit number shown on the phone.' };
  setBusy('pair', 'Pairing');
  broadcastSoon();
  try {
    const r = await adb(['pair', address, code], 15000);
    const out = `${r.out}\n${r.err}`.trim();
    if (/Successfully paired/i.test(out)) {
      log('ok', `Paired with ${address.split(':')[0]}`);
      const ep = ensureEndpointForPaired(address.split(':')[0], Number(address.split(':')[1]), null);
      // Try to discover the TLS connect port via mDNS
      const mdns = await discoverConnectService(address.split(':')[0]);
      if (mdns) {
        ep.port = mdns.port;
        ep.enabled = true;
        ep.mode = null;
        if (mdns.name) ep.name = mdns.name;
        saveConfig();
        const res = await connectEndpoint(ep.id, { auto: false });
        if (res.ok) return { ok: true, message: 'Paired and connected over Wi-Fi.' };
      }
      return { ok: true, message: 'Paired. Now turn on the Wi-Fi switch for this phone (or add its Wireless debugging IP:port below).' };
    }
    let error = 'Pairing failed. Check the address and code on the phone, and that both are on the same Wi-Fi.';
    if (/wrong password|bad password|pairing code/i.test(out)) error = "That pairing code wasn't accepted. On the phone tap “Pair device with pairing code” again for a fresh code.";
    else if (/refused|timed out|failed to connect|No route/i.test(out)) error = `Couldn't reach ${address}. Make sure the phone's Wireless debugging screen is open and the address is right.`;
    else if (/already paired/i.test(out)) error = 'This phone is already paired with this Mac. Just connect using its IP and port.';
    return { ok: false, error };
  } finally { clearBusy('pair'); broadcastSoon(); }
}

function ensureEndpointForPaired(host, port, name) {
  const existing = Object.values(config.endpoints).find((e) => e.host === host && e.port === port);
  if (existing) return existing;
  const ep = { id: newEndpointId(), host, port, enabled: false, mode: null, name: name || host, androidId: null, createdAt: now(), lastSeen: null };
  config.endpoints[ep.id] = ep;
  saveConfig();
  return ep;
}

async function discoverConnectService(host) {
  const r = await adb(['mdns', 'services'], 5000);
  const lines = r.out.split('\n');
  let pairingFound = false;
  for (const line of lines) {
    const m = /^\s*(\S+)\s+(\d+\.\d+\.\d+\.\d+):(\d+)\s*$/.exec(line);
    if (!m) continue;
    const [, svcName, ip, port] = m;
    if (ip !== host) continue;
    if (/_adb-tls-connect\._tcp/.test(svcName)) return { port: Number(port) };
    if (/_adb-tls-pairing\._tcp/.test(svcName)) pairingFound = true;
  }
  return null;
}

async function connectAddress(address) {
  address = String(address || '').trim();
  if (!validAddress(address)) return { ok: false, error: 'Enter an address like 192.168.1.4:5555' };
  const [host, portStr] = address.split(':');
  const port = Number(portStr);
  if (!(port > 0 && port < 65536)) return { ok: false, error: 'That port number looks off.' };
  const ep = ensureEndpointForPaired(host, port, host);
  ep.enabled = true;
  ep.mode = null;
  saveConfig();
  const res = await connectEndpoint(ep.id, { auto: false });
  if (!res.ok) {
    ep.enabled = false;
    saveConfig();
    log('error', `Couldn't connect to ${address}. ${res.error || ''}`.trim());
    return res;
  }
  return { ok: true, message: `Connected to ${address}.` };
}

async function forgetEntity(entityId) {
  const ent = findEntity(entityId);
  if (!ent) return { ok: false, error: 'That device is no longer here.' };
  if (ent.endpoint) {
    const ep = config.endpoints[ent.endpoint.id];
    if (ep?.enabled) await wirelessOff(entityId);
    if (ep) { closeBridge(ep.id); delete config.endpoints[ep.id]; epRt.delete(ep.id); epHeal.delete(ep.id); }
  }
  if (ent.adHoc) await adb(['disconnect', ent.adHoc.serial], 4000);
  if (config.selectedId === entityId) config.selectedId = null;
  saveConfigNow();
  log('info', `Removed ${ent.name} from saved Wi-Fi devices`);
  return { ok: true };
}

// ───────────────────────────── healing ─────────────────────────────
// Recovery picks a plan from the current diagnosis, tries the steps in order
// (reconnect → restart ADB → refresh mDNS → re-pair hint), records the result
// in healStats and says why in Activity.

function newEndpointHealState(ep) {
  const entities = buildEntities();
  const entity = entities.find((e) => e.endpoint?.id === ep.id);
  const diag = diagnose(entities);
  const causes = entity ? (diag.devices[entity.id]?.causes || []) : [];
  return {
    plan: healPlanFor(causes),
    index: 0,
    causes,
    causeTitle: causeTitleFor(causes, 'Wi-Fi connection dropped'),
    hint: healHintFor(causes),
    name: ep.name || entity?.name || ep.host,
    hintLogged: false,
    running: false,
    exhausted: false,
  };
}

async function refreshMdnsForEndpoint(ep) {
  let changed = false;
  const entities = buildEntities();
  const entity = entities.find((e) => e.endpoint?.id === ep.id);
  if (entity && entity.wired?.state === 'device' && entity.ip
    && /^\d+\.\d+\.\d+\.\d+$/.test(entity.ip) && entity.ip !== ep.host) {
    ep.host = entity.ip;
    ep.mode = null;
    closeBridge(ep.id);
    changed = true;
  }
  const services = await refreshMdnsFactsNow();
  const svc = services.find((s) => s.type === 'connect' && s.host === ep.host);
  if (svc && svc.port !== ep.port) {
    ep.port = svc.port;
    ep.mode = null;
    closeBridge(ep.id);
    changed = true;
  }
  if (changed) {
    diagnosisFacts.reach.delete(ep.id);
    saveConfig();
  }
  return { changed, services };
}

async function runEndpointHeal(ep) {
  let state = epHeal.get(ep.id);
  if (!state) {
    state = newEndpointHealState(ep);
    epHeal.set(ep.id, state);
  }
  if (state.running) return false;
  state.running = true;
  try {
    if (state.index >= state.plan.length) {
      state.exhausted = true;
      if (!state.hintLogged) {
        state.hintLogged = true;
        recordHealAttempt('rePairHint', state.causeTitle);
        log('warn', `${state.name}: couldn’t reconnect automatically — cause looks like “${state.causeTitle}”. Next step: ${state.hint}.`);
      }
      const res = await connectEndpoint(ep.id, { auto: true });
      if (res.ok) {
        recordHealWin('reconnect', state.causeTitle);
        log('ok', `${state.name}: reconnect worked — back online.`);
        epHeal.delete(ep.id);
      }
      return res.ok;
    }

    const action = state.plan[state.index++];
    if (action === 'rePairHint') {
      state.hintLogged = true;
      recordHealAttempt(action, state.causeTitle);
      log('warn', `${state.name}: cause looks like “${state.causeTitle}”. Next step: ${state.hint}.`);
      return false;
    }

    recordHealAttempt(action, state.causeTitle);
    log('info', `${state.name}: cause looks like “${state.causeTitle}”. Trying ${HEAL_LABELS[action]}.`);
    let res = null;
    if (action === 'reconnect') {
      res = await connectEndpoint(ep.id, { auto: true });
    } else if (action === 'restartAdb') {
      const rr = await restartAdb();
      if (!rr.ok) {
        log('warn', `${state.name}: restart ADB didn’t work — ${rr.error || 'unknown error'}.`);
        return false;
      }
      res = await connectEndpoint(ep.id, { auto: true });
    } else if (action === 'refreshMdns') {
      const refreshed = await refreshMdnsForEndpoint(ep);
      if (refreshed.changed) log('info', `${state.name}: found a new Wi-Fi address ${ep.host}:${ep.port}.`);
      res = await connectEndpoint(ep.id, { auto: true });
    }

    if (res && res.ok) {
      recordHealWin(action, state.causeTitle);
      log('ok', `${state.name}: ${HEAL_LABELS[action]} worked — back online.`);
      epHeal.delete(ep.id);
      return true;
    }
    const next = state.index < state.plan.length ? HEAL_LABELS[state.plan[state.index]] : 'the on-phone hint';
    log('info', `${state.name}: ${HEAL_LABELS[action]} didn’t work — next will try ${next}.`);
    return false;
  } finally {
    state.running = false;
  }
}

// ───────────────────────────── wired guard ─────────────────────────────
// On this Mac, macOS sometimes drops the phone from `adb devices` while it is still
// physically on the USB bus (it looks like ADB only loses the phone once it's been
// plugged in a while). When that happens a plain `adb reconnect` doesn't help, but
// restarting the ADB server brings it back. So: if a phone we know from USB is still
// visible to macOS (ioreg) but missing from adb, restart the ADB server for it.

const guard = { attempts: 0, lastTry: 0, checkedAt: 0, running: false, warnedFor: '', sawMissing: false, quietUntil: 0, lastStep: '', lastCause: '' };
let autoPickDone = false;

function usbPhones() {
  return new Promise((resolve) => {
    execFile('/usr/sbin/ioreg', ['-p', 'IOUSB', '-w0', '-l'], { maxBuffer: 16 * 1024 * 1024, timeout: 4000 }, (err, out) => {
      if (!out) return resolve([]);
      const vendorRe = /vivo|iqoo|google|pixel|samsung|oneplus|oppo|realme|xiaomi|redmi|poco|motorola|sony|honor|huawei|nothing|asus|zte|lenovo|meizu|nubia|fairphone|android/i;
      const entries = [];
      let cur = null;
      for (const line of String(out).split('\n')) {
        if (line.length > 600) continue;
        if (/\+-o /.test(line)) { cur = { product: '', vendor: '', serial: '' }; entries.push(cur); continue; }
        if (!cur) continue;
        let m;
        if ((m = /"USB Product Name" = "([^"]+)"/.exec(line))) cur.product = m[1];
        else if ((m = /"USB Vendor Name" = "([^"]+)"/.exec(line))) cur.vendor = m[1];
        else if ((m = /"(?:kUSBSerialNumberString|USB Serial Number)" = "([^"]+)"/.exec(line))) { if (!cur.serial) cur.serial = m[1]; }
      }
      resolve(entries.filter((e) => e.serial && (vendorRe.test(e.vendor) || vendorRe.test(e.product) || config.knownUsb.includes(e.serial))));
    });
  });
}

function scheduleWiredGuard() {
  setTimeout(runWiredGuard, 80);
}

async function runWiredGuard() {
  if (guard.running) return;
  guard.running = true;
  try {
    const missing = guard.missing || [];
    guard.attempts++;
    const missingName = (serialMeta.get(missing[0])?.info && nameFromInfo(serialMeta.get(missing[0]).info)) || 'Phone';
    const cause = 'Phone is plugged in but ADB lost it';
    const step = guard.attempts === 1 ? 'reconnect' : guard.attempts === 2 ? 'restartAdb' : 'refreshMdns';
    guard.lastStep = step;
    guard.lastCause = cause;
    log('info', missing.length > 1
      ? `Phones are plugged in but ADB lost them — cause looks like “${cause}”. Trying ${HEAL_LABELS[step]}.`
      : `${missingName}: cause looks like “${cause}”. Trying ${HEAL_LABELS[step]}.`);
    if (guard.attempts === 1) {
      for (const s of missing) recordHistory(`usb:${s}`, 'drop');
      notify('Phone dropped', missing.length > 1
        ? `${missing.length} phones are still plugged in but ADB lost them. Reconnecting…`
        : `${missingName} is still plugged in but ADB lost it. Reconnecting…`, `drop:wired:${missing.join(',') || 'unknown'}`, 'drop');
    }
    recordHealAttempt(step, cause);
    guard.lastTry = now();
    guard.quietUntil = now() + 6000;

    if (step === 'reconnect') {
      await adb(['reconnect'], 5000);
      await sleep(300);
      await tick(true);
    } else if (step === 'restartAdb') {
      for (const key of [...busy.keys()]) clearBusy(key);
      await adb(['kill-server'], 6000);
      await sleep(250);
      await adb(['start-server'], 10000);
      for (const b of [...bridges.keys()]) closeBridge(b);
      for (const ep of Object.values(config.endpoints)) {
        const r = rt(ep.id); r.miss = 0; r.wasOffline = false; r.failLogged = false; r.lastFailAt = 0; r.lookLogged = false;
      }
      rawDevices = [];
      lastRestartTry = now();
      await sleep(600);
      await tick(true);
    } else {
      const services = await refreshMdnsFactsNow();
      for (const ep of Object.values(config.endpoints)) {
        const svc = services.find((s) => s.type === 'connect' && s.host === ep.host);
        if (svc && svc.port !== ep.port) {
          ep.port = svc.port;
          ep.mode = null;
          closeBridge(ep.id);
          diagnosisFacts.reach.delete(ep.id);
          saveConfig();
        }
      }
      await sleep(200);
      await tick(true);
    }

    const recovered = missing.some((s) => rawDevices.some((d) => d.serial === s && !isNetworkSerial(d.serial)));
    if (!recovered) {
      log('info', `${missingName}: ${HEAL_LABELS[step]} didn’t work.`);
    }
  } catch { /* next tick will try again */ }
  finally { guard.running = false; }
}

// ───────────────────────────── polling loop ─────────────────────────────

async function tick(forceRestartCheck = false) {
  if (ticking) return false;
  ticking = true;
  let anyNeedsReconnect = false;
  try {
    if (!adbFound) return false;
    const r = await adb(['devices', '-l'], 5000);
    if (!r.ok) {
      const wasOk = serverOk;
      serverOk = false;
      serverError = r.err || 'adb did not respond';
      if (wasOk) log('error', 'ADB server is not responding — trying to restart it.');
      if (now() - lastRestartTry > 5000 || forceRestartCheck) {
        lastRestartTry = now();
        const s = await adb(['start-server'], 8000);
        if (s.ok) { serverOk = true; serverError = ''; log('info', 'ADB server is back.'); }
      }
      return false;
    }
    if (!serverOk) { serverOk = true; serverError = ''; }
    rawDevices = parseDevices(r.out);

    // Clean stale localhost bridge entries from earlier runs
    for (const d of rawDevices) {
      if (isNetworkSerial(d.serial) && isLoopbackSerial(d.serial)) {
        const owned = [...bridges.values()].some((b) => `127.0.0.1:${b.port}` === d.serial);
        if (!owned && !cleanedSerials.has(d.serial)) {
          cleanedSerials.add(d.serial);
          adb(['disconnect', d.serial], 3000).then(() => broadcastSoon());
        }
      }
    }
    for (const s of [...cleanedSerials]) if (!rawDevices.some((d) => d.serial === s)) cleanedSerials.delete(s);

    // "Allow" prompts
    for (const d of rawDevices) {
      if (d.state === 'unauthorized') {
        if (!unauthLogged.has(d.serial)) {
          unauthLogged.add(d.serial);
          const info = serialMeta.get(d.serial)?.info;
          log('warn', `Tap “Allow” on your phone to let this Mac debug it (${nameFromInfo(info) || (isNetworkSerial(d.serial) ? d.serial : 'Android device')}).`);
        }
      } else if (unauthLogged.has(d.serial)) unauthLogged.delete(d.serial);
    }

    // Plug / unplug events for wired devices (emulators are ignored — they come and go on their own)
    const wiredNow = new Set(rawDevices.filter((d) => !isNetworkSerial(d.serial) && !d.serial.startsWith('emulator-')).map((d) => d.serial));
    // Remember phones that have been seen on USB, so we can look after them later
    for (const s of wiredNow) {
      if (!config.knownUsb.includes(s)) { config.knownUsb.push(s); saveConfig(); }
    }
    if (!primed) {
      for (const s of wiredNow) seenSerials.add(s);
      primed = true;
    } else {
      for (const s of wiredNow) {
        if (!seenSerials.has(s)) {
          seenSerials.add(s);
          const info = serialMeta.get(s)?.info;
          const name = nameFromInfo(info) || 'Phone';
          log('ok', `${name} connected via USB`);
          if (guard.attempts > 0) {
            recordHistory(`usb:${s}`, 'heal');
            notify('Phone healed', `${name} reconnected via USB.`, `heal:wired:${s}`, 'heal');
            if (guard.lastStep) {
              recordHealWin(guard.lastStep, guard.lastCause || 'Phone is plugged in but ADB lost it');
              log('ok', `${name}: ${HEAL_LABELS[guard.lastStep]} worked — back online.`);
            }
          } else {
            recordHistory(`usb:${s}`, 'connect');
            notify('Phone connected', `${name} connected via USB.`, `connect:wired:${s}`, 'connect');
          }
        }
      }
      const gone = [...seenSerials].filter((s) => !wiredNow.has(s));
      if (gone.length) {
        // A phone that is still on the USB bus was dropped by ADB, not unplugged — let the wired guard handle it.
        let onBus = [];
        if (now() >= guard.quietUntil && gone.some((s) => config.knownUsb.includes(s))) {
          try { onBus = await usbPhones(); } catch { onBus = []; }
        }
        for (const s of gone) {
          seenSerials.delete(s);
          if (guard.running || now() < guard.quietUntil) continue;
          if (onBus.some((u) => u.serial === s)) continue;
          const info = serialMeta.get(s)?.info;
          const name = nameFromInfo(info) || 'Phone';
          log('info', `${name} unplugged from USB`);
          recordHistory(`usb:${s}`, 'drop');
          notify('Phone disconnected', `${name} was unplugged from USB.`, `drop:wired:${s}`, 'drop');
        }
      }
    }

    // Wired guard: a known USB phone is still plugged in but has vanished from adb
    {
      const missing = config.knownUsb.filter((s) => !wiredNow.has(s));
      if (!guard.running) {
        if (!missing.length) { guard.attempts = 0; guard.missing = []; guard.warnedFor = ''; }
        else if (now() - guard.checkedAt > 1500 && now() - guard.lastTry > 16000) {
          guard.checkedAt = now();
          const usb = await usbPhones();
          const present = missing.filter((s) => usb.some((u) => u.serial === s));
          guard.missing = present;
          if (present.length) {
            if (guard.attempts < 3) scheduleWiredGuard();
            else {
              const key = present.join(',');
              if (guard.warnedFor !== key) {
                guard.warnedFor = key;
                for (const s of present) recordHistory(`usb:${s}`, 'fail');
                const cause = 'Phone is plugged in but ADB lost it';
                recordHealAttempt('rePairHint', cause);
                log('warn', `Couldn’t reconnect the phone automatically — cause looks like “${cause}”. Next step: re-pair on the phone (or try another USB cable or port, or unplug and plug the phone back in).`);
                notify('Couldn’t reconnect phone', 'ADB keeps losing the phone even though it is plugged in. Try another USB cable or port, or pair it again.', `giveup:wired:${key}`, 'fail');
              }
              guard.lastTry = now();
            }
          }
        }
      }
    }

    // Wi-Fi watchdog
    for (const ep of Object.values(config.endpoints)) {
      if (!ep.enabled) continue;
      const r2 = rt(ep.id);
      const owned = ownedSerials(ep);
      const mine = rawDevices.filter((d) => owned.includes(d.serial));
      const online = mine.some((d) => d.state === 'device');
      const unauth = mine.some((d) => d.state === 'unauthorized');
      if (online) {
        r2.sessionOnline = true; r2.miss = 0; r2.wasOffline = false; r2.failLogged = false; r2.lastFailAt = 0; r2.lookLogged = false;
        epHeal.delete(ep.id);
        ep.lastSeen = now();
        continue;
      }
      if (unauth) { r2.miss = 0; continue; } // waiting for the user to tap Allow
      r2.miss++;
      if (r2.miss === 2) {
        if (r2.sessionOnline) {
          r2.wasOffline = true;
          epHeal.delete(ep.id);
          recordHistory(`ep:${ep.id}`, 'drop');
          log('warn', `Wi-Fi dropped for ${ep.name || ep.host} — reconnecting`);
          notify('Phone dropped', `${ep.name || ep.host} dropped off Wi-Fi. Reconnecting…`, `drop:wifi:${ep.id}`, 'drop');
        } else if (!r2.lookLogged) { r2.lookLogged = true; log('info', `Looking for ${ep.name || ep.host} over Wi-Fi…`); }
      }
      if (r2.miss >= 2 && !busy.has('ep:' + ep.id) && now() - r2.lastAttempt > 4500) {
        r2.lastAttempt = now();
        anyNeedsReconnect = true;
        runEndpointHeal(ep).catch(() => {});
      }
    }
    return anyNeedsReconnect;
  } finally {
    ticking = false;
    refreshDueMeta();
    refreshDiagnosisFacts().then(() => broadcastSoon()).catch(() => {});
    broadcastSoon();
  }
}

// On start-up, reconnect endpoints that were left on, one at a time.
async function startupReconnect() {
  for (const ep of Object.values(config.endpoints)) {
    if (!ep.enabled) continue;
    const r = rt(ep.id);
    r.lastAttempt = now();
    await connectEndpoint(ep.id, { auto: true });
  }
}

// ───────────────────────────── snapshot + SSE ─────────────────────────────

const clients = new Set();
let lastSentJson = '';
let broadcastTimer = null;

function snapshot() {
  const entities = buildEntities();
  let selectedId = config.selectedId;
  const cur = entities.find((e) => e.id === selectedId);
  const hasPhone = entities.some((e) => e.online && e.kind !== 'emulator');
  // On first open, prefer a real phone over an emulator that happened to be selected earlier.
  if (!cur || (!autoPickDone && cur.kind === 'emulator' && hasPhone)) {
    const pick = (hasPhone && entities.find((e) => e.online && e.kind !== 'emulator')) || entities.find((e) => e.online) || entities[0] || null;
    selectedId = pick ? pick.id : null;
    if (pick && pick.kind !== 'emulator') autoPickDone = true;
    if (selectedId !== config.selectedId) { config.selectedId = selectedId; saveConfig(); }
  }
  return {
    schemaVersion: SNAPSHOT_SCHEMA_VERSION,
    app: 'adb-anchor',
    adb: { found: adbFound, version: adbVersion, serverOk, error: serverError },
    entities,
    selectedId,
    logs: logs.slice(-60),
    mobile: mobileInfo(),
    settings: { ...config.settings },
    stats: computeStats(),
    diagnosis: diagnose(entities),
    healStats: config.healStats,
    recordings: [...recordings.values()].map((r) => ({ entityId: r.entityId, startedAt: r.startedAt })),
    scrcpy: { found: !!SCRCPY },
  };
}
function broadcastSoon() {
  if (broadcastTimer) return;
  broadcastTimer = setTimeout(() => { broadcastTimer = null; broadcast(); }, 60);
}
function broadcast(force = false) {
  const snap = snapshot();
  const json = JSON.stringify(snap);
  if (!force && json === lastSentJson) return;
  lastSentJson = json;
  const payload = `data: ${json}\n\n`;
  for (const res of clients) { try { res.write(payload); } catch {} }
}
function sendTo(res, snap) {
  try { res.write(`data: ${JSON.stringify(snap)}\n\n`); } catch {}
}

// ───────────────────────────── HTTP ─────────────────────────────

const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };

function readBody(req) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', (c) => { data += c; if (data.length > 65536) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(data || '{}')); } catch { resolve({}); } });
    req.on('error', () => resolve({}));
  });
}

// Every action result has the same envelope: { ok: true, message?, ... } or { ok: false, error }.
// Extra success fields (settings, services, needsReconnect, …) are kept for existing callers.
function normalizeActionResult(out) {
  const src = out && typeof out === 'object' ? out : {};
  if (src.ok === true) {
    const res = { ...src, ok: true };
    if ('error' in res) delete res.error;
    if (res.message !== undefined) res.message = String(res.message);
    return res;
  }
  const res = { ...src, ok: false };
  res.error = typeof src.error === 'string' && src.error.trim() ? src.error.trim() : 'The action failed.';
  if (res.message !== undefined) res.message = String(res.message);
  return res;
}

// Long-poll helper: entityId is optional. With an id, online/offline is about that entity
// (missing counts as offline). Without one, device-online means any entity is online and
// device-offline means none are online.
function waitPredicate(snap, until, entityId) {
  const entities = Array.isArray(snap.entities) ? snap.entities : [];
  if (entityId) {
    const entity = entities.find((e) => e.id === entityId) || null;
    const online = !!(entity && entity.online);
    return { matched: until === 'device-online' ? online : !online, entity };
  }
  if (until === 'device-online') {
    const entity = entities.find((e) => e.online) || null;
    return { matched: !!entity, entity };
  }
  return { matched: entities.every((e) => !e.online), entity: null };
}

async function handleAction(body) {
  const type = body.type;
  switch (type) {
    case 'select': {
      config.selectedId = body.id || null;
      autoPickDone = true;
      saveConfig();
      return { ok: true };
    }
    case 'settings-set': {
      const patch = body.settings && typeof body.settings === 'object' ? body.settings : body;
      const next = { ...config.settings };
      for (const key of ['keepRunning', 'launchAtLogin', 'notify']) {
        if (key in patch) {
          if (typeof patch[key] !== 'boolean') return { ok: false, error: `${key} must be true or false.` };
          next[key] = patch[key];
        }
      }
      if ('webhookUrl' in patch) {
        if (typeof patch.webhookUrl !== 'string') return { ok: false, error: 'webhookUrl must be text.' };
        const value = patch.webhookUrl.trim();
        if (value.length > 2048) return { ok: false, error: 'Webhook URL is too long.' };
        if (value && !/^https?:\/\//i.test(value)) return { ok: false, error: 'Webhook URL must start with http:// or https://.' };
        next.webhookUrl = value;
      }
      if ('shotsDir' in patch) {
        if (typeof patch.shotsDir !== 'string') return { ok: false, error: 'shotsDir must be text.' };
        const value = patch.shotsDir.trim();
        if (value.length > 1024) return { ok: false, error: 'Screenshot folder path is too long.' };
        next.shotsDir = value;
      }
      const wasRunning = config.settings.keepRunning;
      const wasLaunchAtLogin = config.settings.launchAtLogin;
      const wasNotify = config.settings.notify;
      const wasWebhookUrl = config.settings.webhookUrl;
      const normalized = normalizeSettings(next);
      if (normalized.launchAtLogin !== wasLaunchAtLogin) {
        const applied = await setLaunchAtLogin(normalized.launchAtLogin);
        if (!applied.ok) return { ok: false, error: applied.error || 'Could not update Launch at login.' };
      }
      config.settings = normalized;
      saveConfigNow();
      if (config.settings.keepRunning !== wasRunning) {
        log('info', config.settings.keepRunning
          ? 'Always-running is on. ADB Anchor will stay in the background.'
          : 'Always-running is off. ADB Anchor will quit about 5 minutes after the window closes.');
      }
      if (config.settings.launchAtLogin !== wasLaunchAtLogin) {
        log('info', config.settings.launchAtLogin
          ? 'Launch at login is on. ADB Anchor will start when you log in.'
          : 'Launch at login is off. ADB Anchor will only start when you open it.');
      }
      if (config.settings.notify !== wasNotify) {
        log('info', config.settings.notify ? 'Notifications are on.' : 'Notifications are off.');
      }
      if (config.settings.webhookUrl !== wasWebhookUrl) {
        webhookLastError = '';
        log('info', config.settings.webhookUrl ? 'Webhook notifications are on.' : 'Webhook notifications are off.');
      }
      return { ok: true, settings: { ...config.settings } };
    }
    case 'webhook-test': {
      const url = typeof body.url === 'string' ? body.url.trim() : config.settings.webhookUrl;
      if (!url) return { ok: false, error: 'Add a webhook URL first.' };
      if (url.length > 2048) return { ok: false, error: 'Webhook URL is too long.' };
      if (!/^https?:\/\//i.test(url)) return { ok: false, error: 'Webhook URL must start with http:// or https://.' };
      if (url !== config.settings.webhookUrl) {
        config.settings.webhookUrl = url;
        webhookLastError = '';
        saveConfigNow();
        log('info', 'Webhook notifications are on.');
      }
      const res = await sendWebhook(url, 'ADB Anchor', 'Test notification — webhooks are working.');
      if (res.ok) {
        webhookLastError = '';
        log('info', 'Test webhook delivered.');
        return { ok: true, message: 'Test webhook delivered.', settings: { ...config.settings } };
      }
      log('warn', `Webhook test failed: ${res.error}.`);
      return { ok: false, error: `Webhook delivery failed: ${res.error}.`, settings: { ...config.settings } };
    }
    case 'refresh': {
      rawDevices = parseDevices((await adb(['devices', '-l'], 5000)).out || '');
      for (const d of rawDevices) if (d.state === 'device') await fetchInfo(d.serial, { maxAge: 0 });
      broadcast();
      return { ok: true };
    }
    case 'mdns-refresh': {
      const services = await refreshMdnsFactsNow();
      broadcastSoon();
      return { ok: true, services, error: diagnosisFacts.mdns.error || '' };
    }
    case 'wireless-on': return wirelessOn(body.entityId);
    case 'wireless-off': return wirelessOff(body.entityId);
    case 'wireless': return body.on ? wirelessOn(body.entityId) : wirelessOff(body.entityId);
    case 'reconnect': return reconnectEntity(body.entityId);
    case 'restart-adb': {
      const res = await restartAdb();
      if (res.ok) startupReconnect();
      return res;
    }
    case 'pair': return pairDevice(body.address, body.code);
    case 'connect-address': {
      const res = await connectAddress(body.address);
      if (res.message) log('ok', res.message);
      return res;
    }
    case 'forget': return forgetEntity(body.entityId);
    case 'mobile-new-code': {
      config.mobileCode = newMobileCode();
      saveConfig();
      log('info', 'New phone access code. Phones that are already linked stay linked.');
      return { ok: true, message: 'New code. Phones that are already linked stay linked.' };
    }
    case 'mobile-unlink-all': {
      const count = Object.keys(config.mobileTokens || {}).length;
      config.mobileTokens = {};
      saveConfig();
      log('info', count ? 'All phones were unlinked from ADB Anchor.' : 'No phones were linked.');
      return { ok: true, message: count ? 'All phones unlinked.' : 'No phones were linked.' };
    }
    case 'install-mobile': return installMobile(body.entityId);
    case 'install-apk': return installApk(body.entityId, body.path);
    case 'screenshot': return captureScreenshot(body.entityId);
    case 'record': {
      const op = body.op || body.action;
      if (op === 'start') return startRecording(body.entityId);
      if (op === 'stop') return stopRecording(body.entityId);
      return { ok: false, error: 'record needs start or stop.' };
    }
    case 'reveal': return revealArtifact(body.path);
    case 'mirror': return mirrorEntity(body.entityId);
    case 'quick': return runQuickAction(body.entityId, body.name || body.quick);
    case 'quit': {
      log('info', 'ADB Anchor stopped. Wi-Fi links handled by the bridge were closed.');
      saveConfigNow();
      setTimeout(() => shutdown(0), 250);
      return { ok: true };
    }
    default: return { ok: false, error: 'Unknown action' };
  }
}

// ───────────────────────────── phone app link (LAN) ─────────────────────────────
// A second listener, reachable from the phone over Wi-Fi, with its own tiny API.
// Linking needs the 6-digit code shown in the desktop app; after that the phone holds a token.

let mobileServer = null;
let discoverySocket = null;
const linkFailures = new Map(); // ip -> { fails, until }

function lanAddresses() {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const a of list || []) {
      if (a.family !== 'IPv4' || a.internal) continue;
      if (/^(utun|awdl|llw|bridge|lo)/.test(name)) continue;
      out.push({ name, address: a.address });
    }
  }
  const score = (x) => (/^en\d/.test(x.name) ? 0 : /^en/.test(x.name) ? 1 : 2);
  out.sort((a, b) => score(a) - score(b));
  return out;
}
function primaryLanAddress() {
  const list = lanAddresses();
  return list.length ? list[0].address : null;
}
function macName() {
  return os.hostname().replace(/\.(local|lan|home)$/i, '');
}

// The phone app shows these Mac details on its home screen. They almost never change, so read once at startup.
let macSystem = { model: '', chip: '', osVersion: '' };
async function readMacDetails() {
  try {
    const [hw, sw] = await Promise.all([
      runCommand('/usr/sbin/system_profiler', ['SPHardwareDataType'], 8000),
      runCommand('/usr/bin/sw_vers', ['-productVersion'], 4000),
    ]);
    const field = (label) => {
      const m = new RegExp(`^\\s*${label}:\\s*(.+)$`, 'm').exec(hw.out || '');
      return m ? m[1].trim() : '';
    };
    const chip = field('Chip') || field('Processor Name') || (os.cpus()[0]?.model || '').replace(/\s+/g, ' ').trim();
    macSystem = {
      model: field('Model Name') || field('Model Identifier') || 'Mac',
      chip,
      osVersion: (sw.out || '').trim(),
    };
  } catch {}
}

function mobileInfo() {
  const host = primaryLanAddress();
  return {
    port: MOBILE_PORT,
    host,
    address: host ? `${host}:${MOBILE_PORT}` : null,
    code: config.mobileCode,
    linked: Object.keys(config.mobileTokens || {}).length,
    hasApk: fs.existsSync(MOBILE_APK),
    listening: !!(mobileServer && mobileServer.listening),
  };
}

function mobileState() {
  const snap = snapshot();
  const info = mobileInfo();
  return {
    ok: true,
    app: 'adb-anchor',
    mac: {
      name: macName(),
      host: primaryLanAddress(),
      port: MOBILE_PORT,
      model: macSystem.model,
      chip: macSystem.chip,
      osVersion: macSystem.osVersion,
    },
    adb: {
      ok: !!(snap.adb && snap.adb.found && snap.adb.serverOk),
      found: !!(snap.adb && snap.adb.found),
      version: (snap.adb && snap.adb.version) || '',
      serverOk: !!(snap.adb && snap.adb.serverOk),
      error: (snap.adb && snap.adb.error) || '',
    },
    anchor: {
      version: APP_VERSION,
      port: PORT,
      mobilePort: MOBILE_PORT,
      startedAt,
      uptimeSec: Math.max(0, Math.round((now() - startedAt) / 1000)),
      linkedPhones: info.linked,
      linkListening: info.listening,
    },
    settings: {
      keepRunning: !!config.settings.keepRunning,
      launchAtLogin: !!config.settings.launchAtLogin,
      notify: !!config.settings.notify,
    },
    selectedId: snap.selectedId,
    entities: snap.entities.map((e) => ({
      id: e.id,
      kind: e.kind,
      name: e.name,
      brand: e.brand || '',
      model: e.model || '',
      android: e.android || '',
      ip: e.ip || null,
      online: !!e.online,
      status: e.status,
      busy: e.busy || null,
      wired: e.wired ? { state: e.wired.state } : null,
      wifi: { enabled: !!(e.endpoint?.enabled || e.wirelessOn), connected: !!e.wifiConnected },
      canWireless: !!e.canWireless,
      wirelessOn: !!e.wirelessOn,
      saved: !!e.saved,
      battery: e.battery && Number.isFinite(e.battery.level)
        ? { level: e.battery.level, charging: !!e.battery.charging, statusText: e.battery.statusText || '' }
        : null,
    })),
    logs: snap.logs.slice(-12),
    alerts: mobileAlerts,
    stats: computeStats(),
    recentDrops: recentDrops(8),
    serverTime: now(),
  };
}

function sendJson(res, status, obj) {
  try {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(obj));
  } catch { /* client went away */ }
}

function linkLockSeconds(ip) {
  const r = linkFailures.get(ip);
  if (!r) return 0;
  if (r.until > now()) return Math.ceil((r.until - now()) / 1000);
  if (r.until && r.until <= now()) linkFailures.delete(ip);
  return 0;
}
function noteLinkFailure(ip) {
  const r = linkFailures.get(ip) || { fails: 0, until: 0 };
  r.fails += 1;
  if (r.fails >= 5) { r.until = now() + 60000; r.fails = 0; }
  linkFailures.set(ip, r);
  if (linkFailures.size > 200) linkFailures.delete(linkFailures.keys().next().value);
}

function mobileTokenRecord(req) {
  const m = /^Bearer\s+(\S+)$/i.exec(req.headers['authorization'] || '');
  if (!m) return null;
  const rec = config.mobileTokens && config.mobileTokens[m[1]];
  return rec ? { token: m[1], rec } : null;
}

async function handleMobile(req, res) {
  const p = new URL(req.url, 'http://lan').pathname;
  const ip = String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');

  if (p === '/m/ping' && req.method === 'GET') {
    return sendJson(res, 200, { ok: true, app: 'adb-anchor' });
  }

  if (p === '/m/link' && req.method === 'POST') {
    const lock = linkLockSeconds(ip);
    if (lock > 0) return sendJson(res, 429, { ok: false, error: `Too many tries. Wait ${lock} seconds and try again.`, retry: lock });
    const body = await readBody(req);
    const code = String(body.code || '').trim();
    if (code !== config.mobileCode) {
      noteLinkFailure(ip);
      return sendJson(res, 403, { ok: false, error: 'That code doesn’t match the one shown in ADB Anchor on your Mac. Check the Mac and try again.' });
    }
    linkFailures.delete(ip);
    const token = crypto.randomBytes(24).toString('base64url');
    const name = (String(body.name || '').trim().slice(0, 60) || 'Android phone');
    if (!config.mobileTokens || typeof config.mobileTokens !== 'object') config.mobileTokens = {};
    const entries = Object.entries(config.mobileTokens);
    if (entries.length >= 12) {
      entries.sort((a, b) => (a[1].createdAt || 0) - (b[1].createdAt || 0));
      for (const [k] of entries.slice(0, entries.length - 11)) delete config.mobileTokens[k];
    }
    config.mobileTokens[token] = { name, createdAt: now(), lastSeen: now() };
    saveConfig();
    log('ok', `${name} linked to ADB Anchor from the phone app.`);
    return sendJson(res, 200, { ok: true, token, mac: { name: macName(), host: primaryLanAddress(), port: MOBILE_PORT } });
  }

  // Everything below needs the token the phone got when it linked.
  const auth = mobileTokenRecord(req);
  if (!auth) {
    return sendJson(res, 401, { ok: false, error: 'This phone isn’t linked to that Mac anymore. Link it again with the code shown in ADB Anchor.' });
  }
  if (now() - (auth.rec.lastSeen || 0) > 60000) { auth.rec.lastSeen = now(); saveConfig(); }

  if (p === '/m/state' && req.method === 'GET') {
    return sendJson(res, 200, mobileState());
  }

  if (p === '/m/action' && req.method === 'POST') {
    const body = await readBody(req);
    const type = String(body.type || '');
    if (type === 'unlink') {
      delete config.mobileTokens[auth.token];
      saveConfig();
      log('info', `${auth.rec.name || 'A phone'} unlinked from ADB Anchor.`);
      return sendJson(res, 200, { ok: true });
    }
    if (!['reconnect', 'restart-adb', 'wireless', 'wireless-on', 'wireless-off', 'select'].includes(type)) {
      return sendJson(res, 400, { ok: false, error: 'That action isn’t available from the phone app.' });
    }
    const args = { type, entityId: body.entityId, on: !!body.on, id: body.entityId };
    let out;
    try { out = await handleAction(args); } catch (e) { out = { ok: false, error: e?.message || 'Something went wrong.' }; }
    sendJson(res, 200, normalizeActionResult(out));
    broadcastSoon();
    return;
  }

  return sendJson(res, 404, { ok: false, error: 'Not found' });
}

function startMobileServer() {
  mobileServer = http.createServer((req, res) => {
    handleMobile(req, res).catch(() => sendJson(res, 500, { ok: false, error: 'Something went wrong on the Mac. Try again.' }));
  });
  mobileServer.keepAliveTimeout = 10000;
  mobileServer.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      mobileServer = null;
      log('warn', `Phone app link is off because port ${MOBILE_PORT} is already in use.`);
    } else {
      log('warn', 'Phone app link could not start: ' + (err.message || err));
    }
  });
  mobileServer.listen(MOBILE_PORT, '0.0.0.0', () => {
    const host = primaryLanAddress();
    console.log(host ? `[adb-anchor] phone app link on http://${host}:${MOBILE_PORT}` : `[adb-anchor] phone app link listening on port ${MOBILE_PORT}`);
  });
}

// ───────────────────────────── LAN discovery (UDP) ─────────────────────────────
// The phone broadcasts a tiny JSON probe when its saved Mac address stops answering.
// This listener answers with the Mac's name plus the phone listener port, so a new
// DHCP address (or a changed ADB_ANCHOR_MOBILE_PORT) only needs a relink, not retyping.

function startDiscoveryResponder() {
  if (discoverySocket) return;
  try {
    const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    discoverySocket = sock;
    sock.on('error', (err) => {
      if (err && err.code === 'EADDRINUSE') {
        log('warn', `Phone discovery is off because UDP port ${DISCOVERY_PORT} is already in use.`);
      } else {
        log('warn', 'Phone discovery could not start: ' + ((err && err.message) || err));
      }
      try { sock.close(); } catch {}
      if (discoverySocket === sock) discoverySocket = null;
    });
    sock.on('message', (msg, rinfo) => {
      let req;
      try { req = JSON.parse((msg || '').toString('utf8').trim()); } catch { return; }
      if (!req || req.app !== 'adb-anchor' || req.type !== 'discover') return;
      const offer = JSON.stringify({
        app: 'adb-anchor',
        type: 'offer',
        name: macName(),
        host: primaryLanAddress() || '',
        port: MOBILE_PORT,
        mobilePort: MOBILE_PORT,
        version: APP_VERSION,
        ts: now(),
      });
      try { sock.send(offer, rinfo.port, rinfo.address); } catch {}
    });
    sock.bind(DISCOVERY_PORT, '0.0.0.0', () => {
      try { sock.setBroadcast(true); } catch {}
      console.log(`[adb-anchor] discovery responder on udp ${DISCOVERY_PORT}`);
    });
  } catch (e) {
    log('warn', 'Phone discovery could not start: ' + (e?.message || e));
  }
}

function entitySerial(e) {
  if (!e) return null;
  if (e.wired && e.wired.state === 'device') return e.wired.serial;
  if (e.endpoint && e.endpoint.state === 'device' && e.endpoint.serial) return e.endpoint.serial;
  const net = (e.network || []).find((n) => n.state === 'device') || (e.network || [])[0];
  if (net && net.serial) return net.serial;
  return e.wired?.serial || e.endpoint?.serial || null;
}

function resolveShotsDir() {
  const raw = String(config.settings.shotsDir || '').trim();
  if (!raw) return path.join(os.homedir(), 'Desktop');
  if (raw === '~') return os.homedir();
  if (raw.startsWith('~/')) return path.join(os.homedir(), raw.slice(2));
  return path.resolve(os.homedir(), raw);
}

async function installApk(entityId, apkPath, displayName = null) {
  const rawPath = typeof apkPath === 'string' ? apkPath.trim() : '';
  if (!rawPath) return { ok: false, error: 'Choose an APK file to install.' };
  const file = path.resolve(rawPath);
  let stat;
  try { stat = fs.statSync(file); } catch { return { ok: false, error: `APK file not found: ${file}` }; }
  if (!stat.isFile()) return { ok: false, error: `APK file not found: ${file}` };
  if (!/\.apk$/i.test(file)) return { ok: false, error: 'Pick an .apk file.' };
  const e = findEntity(entityId);
  if (!e) return { ok: false, error: 'That device is no longer here.' };
  const serial = entitySerial(e);
  if (!e.online || !serial) return { ok: false, error: 'Connect the phone to this Mac first (USB or Wi-Fi), then try again.' };
  const busyKeys = ['usb:' + serial, 'net:' + serial];
  for (const k of busyKeys) setBusy(k, 'Installing app');
  broadcastSoon();
  try {
    const r = await adb(['-s', serial, 'install', '-r', file], 120000);
    const out = `${r.out || ''}\n${r.err || ''}`;
    if (!r.ok || !/Success/i.test(out)) {
      if (/timed out/i.test(r.err || '') && !out.includes('INSTALL_FAILED')) {
        return { ok: false, error: 'The app install timed out. Unlock the phone and try again.' };
      }
      const code = /INSTALL_FAILED_[A-Z_]+/.exec(out);
      const hint = code ? ` (${code[0].replace(/^INSTALL_FAILED_/, '').replace(/_/g, ' ').toLowerCase()})` : '';
      return { ok: false, error: `The phone didn't accept the app${hint}. Unlock the phone and try again.` };
    }
    const label = displayName || path.basename(file);
    log('ok', `Installed ${label} on ${e.name}.`);
    return { ok: true, message: `Installed ${label} on ${e.name}.`, path: file };
  } finally {
    for (const k of busyKeys) clearBusy(k);
    broadcastSoon();
  }
}

const recordings = new Map(); // serial -> { entityId, serial, remote, startedAt, proc, name }
const recentArtifacts = new Set();
function rememberArtifact(file) {
  recentArtifacts.add(file);
  while (recentArtifacts.size > 50) recentArtifacts.delete(recentArtifacts.values().next().value);
}

function uniqueShotPath(dir, stamp, ext) {
  let file = path.join(dir, `adb-anchor-${stamp}.${ext}`);
  for (let i = 2; fs.existsSync(file); i++) file = path.join(dir, `adb-anchor-${stamp}-${i}.${ext}`);
  return file;
}

function stopChild(proc, ms = 3000) {
  return new Promise((resolve) => {
    if (!proc || proc.exitCode !== null || proc.signalCode) return resolve();
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      try { proc.kill('SIGKILL'); } catch {}
      finish();
    }, ms);
    proc.once('exit', finish);
    proc.once('error', finish);
    try { proc.kill('SIGINT'); } catch { finish(); }
  });
}

async function captureScreenshot(entityId) {
  const e = findEntity(entityId);
  if (!e) return { ok: false, error: 'That device is no longer here.' };
  const serial = entitySerial(e);
  if (!e.online || !serial) return { ok: false, error: 'Connect the phone to this Mac first (USB or Wi-Fi), then try again.' };
  const busyKeys = ['usb:' + serial, 'net:' + serial];
  for (const k of busyKeys) setBusy(k, 'Taking screenshot');
  broadcastSoon();
  try {
    const r = await adbBuffer(['-s', serial, 'exec-out', 'screencap', '-p'], 20000);
    if (!r.ok) {
      if (/timed out/i.test(r.err || '')) return { ok: false, error: 'The screenshot timed out. Unlock the phone and try again.' };
      return { ok: false, error: "Couldn't capture the screen from the phone. Unlock it and try again." };
    }
    const pngMagic = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    if (r.out.length < 8 || !r.out.subarray(0, 8).equals(pngMagic)) {
      return { ok: false, error: "Couldn't capture the screen from the phone. Unlock it and try again." };
    }
    const dir = resolveShotsDir();
    try { fs.mkdirSync(dir, { recursive: true }); } catch {
      return { ok: false, error: `Couldn't create the screenshot folder: ${dir}` };
    }
    const stamp = new Date().toISOString().replace(/[-:.]/g, '');
    const file = uniqueShotPath(dir, stamp, 'png');
    try { fs.writeFileSync(file, r.out); } catch {
      return { ok: false, error: `Couldn't save the screenshot to ${file}` };
    }
    rememberArtifact(file);
    log('ok', `Screenshot saved to ${file}`);
    return { ok: true, message: `Screenshot saved to ${file}`, path: file };
  } finally {
    for (const k of busyKeys) clearBusy(k);
    broadcastSoon();
  }
}

async function startRecording(entityId) {
  const e = findEntity(entityId);
  if (!e) return { ok: false, error: 'That device is no longer here.' };
  const serial = entitySerial(e);
  if (!e.online || !serial) return { ok: false, error: 'Connect the phone to this Mac first (USB or Wi-Fi), then try again.' };
  if (!ADB) return { ok: false, error: 'adb was not found on this Mac.' };
  if (recordings.has(serial)) return { ok: false, error: 'This phone is already recording. Stop the current recording first.' };
  const stamp = new Date().toISOString().replace(/[-:.]/g, '');
  const remote = `/sdcard/adb-anchor-${stamp}.mp4`;
  let proc;
  try {
    proc = spawn(ADB, ['-s', serial, 'shell', 'screenrecord', '--time-limit', '180', remote], { stdio: 'ignore' });
    proc.on('error', () => {});
  } catch (err) {
    return { ok: false, error: `Couldn't start recording on the phone. ${err?.message || ''}`.trim() };
  }
  const rec = { entityId: e.id, serial, remote, startedAt: now(), proc, name: e.name };
  recordings.set(serial, rec);
  log('info', `Recording started on ${e.name}.`);
  broadcastSoon();
  return { ok: true, message: `Recording started on ${e.name}. Press Stop recording when you are done.`, recording: { entityId: rec.entityId, startedAt: rec.startedAt } };
}

async function stopRecording(entityId) {
  const e = findEntity(entityId);
  if (!e) return { ok: false, error: 'That device is no longer here.' };
  const serial = entitySerial(e);
  const rec = serial ? recordings.get(serial) : null;
  if (!rec) return { ok: false, error: 'This phone is not recording.' };
  recordings.delete(serial);
  const busyKeys = ['usb:' + serial, 'net:' + serial];
  for (const k of busyKeys) setBusy(k, 'Saving recording');
  broadcastSoon();
  try {
    await stopChild(rec.proc);
    const dir = resolveShotsDir();
    try { fs.mkdirSync(dir, { recursive: true }); } catch {
      return { ok: false, error: `Couldn't create the recording folder: ${dir}` };
    }
    const stamp = new Date(rec.startedAt || Date.now()).toISOString().replace(/[-:.]/g, '');
    const file = uniqueShotPath(dir, stamp, 'mp4');
    const r = await adb(['-s', serial, 'pull', rec.remote, file], 60000);
    if (!r.ok || !fs.existsSync(file)) {
      const detail = (r.err || r.out || '').trim();
      return { ok: false, error: `Couldn't save the recording from the phone${detail ? `: ${detail}` : '.'}` };
    }
    rememberArtifact(file);
    await adb(['-s', serial, 'shell', 'rm', '-f', rec.remote], 5000);
    log('ok', `Recording saved to ${file}`);
    return { ok: true, message: `Recording saved to ${file}`, path: file };
  } finally {
    for (const k of busyKeys) clearBusy(k);
    broadcastSoon();
  }
}

async function revealArtifact(rawPath) {
  const file = path.resolve(String(rawPath || '').trim());
  if (!rawPath || !recentArtifacts.has(file) || !fs.existsSync(file)) {
    return { ok: false, error: 'That file is no longer available.' };
  }
  const r = await runCommand(OPEN_CMD, ['-R', file], 5000);
  if (!r.ok) return { ok: false, error: `Couldn't reveal the file in Finder${r.err ? `: ${r.err}` : '.'}` };
  return { ok: true, message: 'Revealed in Finder.' };
}

async function mirrorEntity(entityId) {
  const e = findEntity(entityId);
  if (!e) return { ok: false, error: 'That device is no longer here.' };
  if (!SCRCPY) return { ok: false, error: 'scrcpy isn’t installed. Install it with: brew install scrcpy' };
  const serial = entitySerial(e);
  if (!e.online || !serial) return { ok: false, error: 'Connect the phone to this Mac first (USB or Wi-Fi), then try again.' };
  try {
    const child = spawn(SCRCPY, ['-s', serial], {
      detached: true,
      stdio: 'ignore',
      env: { ...process.env, ADB: ADB || process.env.ADB || 'adb' },
    });
    child.on('error', () => {});
    child.unref();
  } catch (err) {
    return { ok: false, error: `Couldn't start scrcpy${err?.message ? `: ${err.message}` : '.'}` };
  }
  log('ok', `Mirroring ${e.name} with scrcpy.`);
  return { ok: true, message: `Mirroring ${e.name} in scrcpy.` };
}

const QUICK_ACTIONS = {
  'wireless-debugging': {
    label: 'Wireless debugging',
    busy: 'Opening Wireless debugging',
    args: ['shell', 'am', 'start', '-a', 'android.settings.WIRELESS_DEBUGGING_SETTINGS'],
    timeout: 15000,
  },
  'developer-options': {
    label: 'Developer options',
    busy: 'Opening Developer options',
    args: ['shell', 'am', 'start', '-a', 'android.settings.APPLICATION_DEVELOPMENT_SETTINGS'],
    timeout: 15000,
  },
  'stay-awake-on': {
    label: 'Stay awake on',
    busy: 'Turning on stay awake',
    args: ['shell', 'svc', 'power', 'stayon', 'true'],
    timeout: 10000,
  },
  'stay-awake-off': {
    label: 'Stay awake off',
    busy: 'Turning off stay awake',
    args: ['shell', 'svc', 'power', 'stayon', 'false'],
    timeout: 10000,
  },
  reboot: {
    label: 'Reboot phone',
    busy: 'Rebooting phone',
    args: ['reboot'],
    timeout: 10000,
  },
};

async function runQuickAction(entityId, name) {
  const action = QUICK_ACTIONS[name];
  if (!action) return { ok: false, error: 'Unknown quick action' };
  const e = findEntity(entityId);
  if (!e) return { ok: false, error: 'That device is no longer here.' };
  const serial = entitySerial(e);
  if (!e.online || !serial) return { ok: false, error: 'Connect the phone to this Mac first (USB or Wi-Fi), then try again.' };
  const busyKeys = ['usb:' + serial, 'net:' + serial];
  for (const k of busyKeys) setBusy(k, action.busy);
  broadcastSoon();
  try {
    const r = await adb(['-s', serial, ...action.args], action.timeout);
    if (!r.ok) {
      if (name === 'reboot') return { ok: false, error: 'The phone didn’t reboot. Unlock it and try again.' };
      if (name.startsWith('stay-awake')) return { ok: false, error: "Couldn't change stay awake on the phone. Unlock it and try again." };
      return { ok: false, error: `Couldn't open ${action.label.toLowerCase()} on the phone. Unlock it and try again.` };
    }
    if (name === 'reboot') {
      log('info', `Rebooting ${e.name}.`);
      return { ok: true, message: `Rebooting ${e.name}…` };
    }
    log('ok', `${action.label} on ${e.name}.`);
    const messages = {
      'wireless-debugging': 'Opened Wireless debugging on the phone.',
      'developer-options': 'Opened Developer options on the phone.',
      'stay-awake-on': 'Stay awake is on.',
      'stay-awake-off': 'Stay awake is off.',
    };
    return { ok: true, message: messages[name] || `${action.label} done.` };
  } finally {
    for (const k of busyKeys) clearBusy(k);
    broadcastSoon();
  }
}

async function installMobile(entityId) {
  if (!fs.existsSync(MOBILE_APK)) return { ok: false, error: 'The phone app file is missing from the ADB Anchor folder.' };
  const e = findEntity(entityId);
  if (!e) return { ok: false, error: 'Pick the phone you want to install it on first.' };
  if (e.kind === 'emulator') return { ok: false, error: 'Pick your real phone, not the emulator.' };
  const serial = entitySerial(e);
  if (!serial) return { ok: false, error: 'Connect the phone to this Mac first (USB or Wi-Fi), then try again.' };
  const host = primaryLanAddress();
  if (!host) return { ok: false, error: 'This Mac isn’t on Wi-Fi or Ethernet right now, so the phone app couldn’t reach it.' };
  const busyKeys = ['usb:' + serial, 'net:' + serial];
  for (const k of busyKeys) setBusy(k, 'Installing phone app');
  broadcastSoon();
  try {
    const r = await adb(['-s', serial, 'install', '-r', MOBILE_APK], 90000);
    const out = (r.out || '') + '\n' + (r.err || '');
    if (!r.ok || !/Success/i.test(out)) {
      const code = /INSTALL_FAILED_[A-Z_]+/.exec(out);
      const hint = code ? ` (${code[0].replace(/^INSTALL_FAILED_/, '').replace(/_/g, ' ').toLowerCase()})` : '';
      return { ok: false, error: `The phone didn’t accept the app${hint}. Unlock the phone and try again.` };
    }
    await adb(['-s', serial, 'shell', 'am', 'start', '-n', MOBILE_ACTIVITY, '--es', 'host', host, '--ei', 'port', String(MOBILE_PORT), '--es', 'code', config.mobileCode], 15000);
    log('ok', `Phone app installed on ${e.name} and linked to this Mac.`);
    return { ok: true, message: `Phone app installed on ${e.name}. Look at your phone — it links itself.` };
  } finally {
    for (const k of busyKeys) clearBusy(k);
    broadcastSoon();
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${HOST}:${PORT}`);
  const p = url.pathname;

  if (p === '/api/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, app: 'adb-anchor', pid: process.pid }));
    return;
  }
  if (p === '/api/version') {
    if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, 405, { ok: false, error: 'Use GET /api/version.' });
    return sendJson(res, 200, { ok: true, app: 'adb-anchor', version: APP_VERSION, schemaVersion: SNAPSHOT_SCHEMA_VERSION });
  }
  if (p === '/api/snapshot') {
    if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, 405, { ok: false, error: 'Use GET /api/snapshot.' });
    everHadClient = true;
    lastClientAt = now();
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(snapshot()));
    return;
  }
  if (p === '/api/wait') {
    if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'Use GET /api/wait.' });
    const until = url.searchParams.get('until') || 'device-online';
    if (until !== 'device-online' && until !== 'device-offline') {
      return sendJson(res, 400, { ok: false, error: 'until must be device-online or device-offline.' });
    }
    const entityId = (url.searchParams.get('entityId') || '').trim() || null;
    const rawTimeout = url.searchParams.get('timeoutMs');
    let timeoutMs = WAIT_DEFAULT_MS;
    if (rawTimeout !== null && rawTimeout.trim() !== '') {
      const text = rawTimeout.trim();
      timeoutMs = /^\d+$/.test(text) ? Number(text) : NaN;
      if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 0 || timeoutMs > WAIT_MAX_MS) {
        return sendJson(res, 400, { ok: false, error: `timeoutMs must be a whole number from 0 to ${WAIT_MAX_MS}.` });
      }
    }
    everHadClient = true;
    lastClientAt = now();
    const waitStarted = now();
    let waitFinished = false;
    let waitTimer = null;
    const finishWait = () => {
      if (waitFinished) return;
      waitFinished = true;
      if (waitTimer) clearInterval(waitTimer);
      const snap = snapshot();
      const { matched, entity } = waitPredicate(snap, until, entityId);
      lastClientAt = now();
      sendJson(res, 200, {
        ok: true,
        until,
        entityId,
        matched,
        timedOut: !matched,
        timeoutMs,
        waitedMs: Math.max(0, now() - waitStarted),
        entity,
        snapshot: snap,
      });
    };
    const checkWait = () => {
      const snap = snapshot();
      const { matched } = waitPredicate(snap, until, entityId);
      if (matched || now() - waitStarted >= timeoutMs) finishWait();
    };
    waitTimer = setInterval(checkWait, 150);
    res.on('close', () => {
      if (waitFinished) return;
      waitFinished = true;
      if (waitTimer) clearInterval(waitTimer);
    });
    checkWait();
    return;
  }
  if (p === '/api/events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write('retry: 1500\n\n');
    clients.add(res);
    everHadClient = true;
    lastClientAt = now();
    // Fresh client: always send full state
    sendTo(res, snapshot());
    if (isFirstClient) { isFirstClient = false; lastSentJson = JSON.stringify(snapshot()); }
    req.on('close', () => { clients.delete(res); lastClientAt = now(); });
    return;
  }
  if (p === '/api/upload-apk') {
    if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'Use POST /api/upload-apk with an APK body.' });
    const entityId = (url.searchParams.get('entityId') || '').trim();
    const rawName = url.searchParams.get('name') || 'app.apk';
    const name = path.basename(rawName);
    if (!entityId) return sendJson(res, 200, { ok: false, error: 'Pick a phone first.' });
    if (!/\.apk$/i.test(name)) return sendJson(res, 200, { ok: false, error: 'Pick an .apk file.' });
    if (!name) return sendJson(res, 200, { ok: false, error: 'Pick an .apk file.' });
    const uploadsDir = path.join(DATA_DIR, 'uploads');
    try { fs.mkdirSync(uploadsDir, { recursive: true }); } catch {
      return sendJson(res, 200, { ok: false, error: 'Couldn’t make an upload folder.' });
    }
    const tmp = path.join(uploadsDir, `upload-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.apk`);
    const maxBytes = 300 * 1024 * 1024;
    try {
      await new Promise((resolve, reject) => {
        const ws = fs.createWriteStream(tmp);
        let size = 0;
        let done = false;
        const finish = (err) => {
          if (done) return;
          done = true;
          if (err) {
            try { req.unpipe(ws); } catch {}
            try { ws.destroy(); } catch {}
            try { fs.rmSync(tmp, { force: true }); } catch {}
            reject(err);
          } else resolve();
        };
        req.on('data', (chunk) => {
          size += chunk.length;
          if (size > maxBytes) {
            const e = new Error('Upload is too large.');
            e.code = 'TOO_LARGE';
            finish(e);
          }
        });
        req.on('aborted', () => finish(new Error('Upload was interrupted.')));
        req.on('error', finish);
        ws.on('error', finish);
        ws.on('finish', () => finish());
        req.pipe(ws);
      });
    } catch (e) {
      if (e?.code === 'TOO_LARGE') return sendJson(res, 413, { ok: false, error: 'That APK is too large (300 MB max).' });
      return sendJson(res, 400, { ok: false, error: 'The APK upload was interrupted.' });
    }
    let out;
    try { out = await installApk(entityId, tmp, name); } finally {
      try { fs.rmSync(tmp, { force: true }); } catch {}
    }
    out = normalizeActionResult(out);
    delete out.path;
    sendJson(res, 200, out);
    broadcastSoon();
    return;
  }
  if (p === '/api/action') {
    if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'Use POST /api/action with a JSON body.' });
    const body = await readBody(req);
    let out;
    try { out = await handleAction(body); } catch (e) { out = { ok: false, error: e?.message || 'Something went wrong.' }; }
    out = normalizeActionResult(out);
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(out));
    broadcastSoon();
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); res.end('Method not allowed'); return; }

  // Static files
  let rel = p === '/' ? '/index.html' : p;
  try { rel = decodeURIComponent(rel); } catch { res.writeHead(400); res.end('Bad request'); return; }
  const filePath = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!filePath.startsWith(PUBLIC_DIR)) { res.writeHead(403); res.end('Forbidden'); return; }
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not found');
      return;
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
});
server.keepAliveTimeout = 10000;

// ───────────────────────────── lifecycle ─────────────────────────────

let everHadClient = false;
let isFirstClient = true;
let lastClientAt = now();
let shuttingDown = false;
let tickTimer = null;
let keepTimer = null;
let idleTimer = null;
let startedAt = now();

function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  clearInterval(tickTimer); clearInterval(keepTimer); clearInterval(idleTimer);
  for (const rec of recordings.values()) { try { rec.proc.kill('SIGINT'); } catch {} }
  recordings.clear();
  for (const id of [...bridges.keys()]) closeBridge(id);
  saveConfigNow();
  try { mobileServer?.close(); } catch {}
  try { discoverySocket?.close(); } catch {}
  discoverySocket = null;
  try { server.close(); } catch {}
  for (const res of clients) { try { res.end(); } catch {} }
  setTimeout(() => process.exit(code), 80);
}

async function startup() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  saveConfigNow(); // keep the phone link code and known phones on disk from the first run
  await readMacDetails();
  startMobileServer();
  startDiscoveryResponder();
  if (!adbFound) {
    log('error', 'adb was not found on this Mac. Install Android platform-tools and reopen ADB Anchor.');
  } else {
    const v = await adb(['version'], 5000);
    adbVersion = (v.out.split('\n')[0] || '').trim();
    const s = await adb(['start-server'], 10000);
    if (!s.ok) { serverOk = false; serverError = s.err || 'Could not start adb'; log('error', 'Could not start the ADB server. ' + serverError); }
    else log('info', 'ADB Anchor is watching for your phone.');
  }
  await tick();
  if (adbFound) startupReconnect();

  tickTimer = setInterval(() => { tick().catch(() => {}); }, 1000);
  keepTimer = setInterval(async () => {
    if (!adbFound) return;
    const targets = rawDevices.filter((d) => isNetworkSerial(d.serial) && d.state === 'device');
    for (const d of targets) await adb(['-s', d.serial, 'shell', 'true'], 3500);
  }, 12000);
  idleTimer = setInterval(() => {
    // Keep running when the user asked us to stay alive, even with no window or active Wi-Fi links.
    if (config.settings.keepRunning) return;
    // Exit quietly if nobody ever opened the window, or if nothing is left running and the window has been closed a while.
    const idle = now() - lastClientAt;
    const anyEnabled = Object.values(config.endpoints).some((e) => e.enabled);
    if (!everHadClient && now() - startedAt > 180000) shutdown(0);
    else if (everHadClient && clients.size === 0 && !anyEnabled && idle > 300000) shutdown(0);
  }, 30000);
}

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') { console.error(`Port ${PORT} is already in use — ADB Anchor is probably already running.`); process.exit(0); }
  console.error(err);
  process.exit(1);
});

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));
process.on('SIGHUP', () => shutdown(0));

server.listen(PORT, HOST, () => {
  console.log(`[adb-anchor] listening on http://${HOST}:${PORT}`);
  startup().catch((e) => { console.error('[adb-anchor] startup error', e); });
});
