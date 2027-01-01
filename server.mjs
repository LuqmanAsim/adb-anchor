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
import {
  parseDevices,
  isNetworkSerial,
  isLoopbackSerial,
  normalizeHealStats,
  normalizeSettings,
  loadConfigFile,
  saveConfigFile,
  HISTORY_KINDS,
  parseHistory,
  computeStatsFrom,
  nameFromInfo,
  buildEntitiesFrom,
  diagnoseGlobalCore,
  diagnoseDeviceCore,
  compareSemver,
  isPaused,
  parseAllowedConnectionTime,
  pairingInfoFromMs,
  pairingExpiresInDays,
  trimHistory,
  historyToCsv,
  HISTORY_DAYS_DEFAULT,
  resolveDeviceKey,
  devicePrefsFor,
  redactDiagnosticsConfig,
  createTokenHash,
  verifyTokenHash,
  hashOpaqueToken,
  normalizeDeepLink,
  normalizePackageName,
  normalizeKeyEvent,
  normalizeInputText,
  normalizeRemotePath,
  INPUT_KEYEVENTS,
  redactAgentArgs,
  CLIPBOARD_MAX,
  CLIPBOARD_TEXT_MAX,
  CLIP_MAX_BYTES,
  CLIP_STORE_MAX_BYTES,
  normalizeClipboardEntry,
  pushClipboardEntry,
  sanitizeUploadName,
  PHOTO_ROOTS,
  normalizePhotoPath,
  findOtpCode,
} from './lib/core.mjs';
import { createRuleEngine } from './lib/rules.mjs';
import { qrSvg } from './lib/qr.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SERVER_FILE = fileURLToPath(import.meta.url);
const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_DIR = path.join(os.homedir(), 'Library', 'Application Support', 'ADB Anchor');
const LEGACY_DATA_DIR = path.join(os.homedir(), 'Library', 'Application Support', 'ADB Dock');
const CONFIG_FILE = path.join(DATA_DIR, 'config.json');
const HISTORY_FILE = path.join(DATA_DIR, 'history.jsonl');
const API_TOKEN_FILE = path.join(DATA_DIR, 'api-token');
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
const APP_VERSION = '2.0.0';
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

function safeUpdateName(name) {
  return path.basename(String(name || 'ADB-Anchor-update.zip')).replace(/[^A-Za-z0-9._-]/g, '_') || 'ADB-Anchor-update.zip';
}

async function downloadUpdate() {
  if (!UPDATE_CHECK_ENABLED) return { ok: false, error: 'Update checking is turned off.' };
  if (!updateState.checkedAt) await checkForUpdate(true);
  if (!updateState.available || !updateState.latest) return { ok: false, error: 'ADB Anchor is already up to date.' };
  const asset = updateState.asset;
  if (!asset || !asset.url) return { ok: false, error: 'This release does not include a downloadable macOS update.' };
  if (updateDownloadInflight) return updateDownloadInflight;
  const version = updateState.latest;
  const dir = path.join(UPDATE_DIR, version);
  const dest = path.join(dir, safeUpdateName(asset.name));
  if (updateDownload.state === 'ready' && updateDownload.version === version && updateDownload.path && fs.existsSync(updateDownload.path)) {
    return { ok: true, ...updateDownload, message: `Update v${version} is already downloaded and verified.` };
  }
  updateDownloadInflight = (async () => {
    fs.mkdirSync(dir, { recursive: true });
    const part = dest + '.part';
    try { fs.rmSync(part, { force: true }); } catch {}
    const expectedSize = asset.size > 0 ? asset.size : 0;
    updateDownload = { state: 'downloading', pct: 0, path: '', error: '', version, bytes: 0, total: expectedSize, verified: false };
    broadcastSoon();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10 * 60 * 1000);
    let fd = null;
    try {
      const headers = { 'User-Agent': `ADB-Anchor/${APP_VERSION}` };
      if (expectedSize) headers['Accept-Encoding'] = 'identity';
      const res = await fetch(asset.url, { headers, signal: controller.signal, redirect: 'follow' });
      if (!res.ok) throw new Error(`Download failed (HTTP ${res.status}).`);
      const contentLength = Number(res.headers.get('content-length')) || 0;
      const total = expectedSize || contentLength;
      updateDownload.total = total;
      fd = fs.openSync(part, 'w');
      const hash = crypto.createHash('sha256');
      let bytes = 0;
      let lastPct = -1;
      let lastBroadcast = 0;
      const reader = res.body?.getReader ? res.body.getReader() : null;
      if (!reader) {
        const buffer = Buffer.from(await res.arrayBuffer());
        fs.writeFileSync(part, buffer);
        hash.update(buffer);
        bytes = buffer.length;
      } else {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value || !value.length) continue;
          const chunk = Buffer.from(value);
          fs.writeSync(fd, chunk);
          hash.update(chunk);
          bytes += chunk.length;
          const pct = total > 0 ? Math.min(99, Math.floor((bytes / total) * 100)) : 0;
          updateDownload.bytes = bytes;
          updateDownload.pct = pct;
          if (pct !== lastPct || now() - lastBroadcast > 250) {
            lastPct = pct; lastBroadcast = now();
            broadcastSoon();
          }
        }
      }
      fs.closeSync(fd); fd = null;
      if (expectedSize && bytes !== expectedSize) throw new Error(`Download size mismatch (got ${bytes} bytes, expected ${expectedSize}).`);
      const sha256 = hash.digest('hex');
      const digest = String(asset.digest || '').trim();
      if (digest) {
        const m = /^(?:sha256:)?([0-9a-f]{64})$/i.exec(digest);
        if (!m) throw new Error('Release checksum is not a valid SHA-256 digest.');
        if (m[1].toLowerCase() !== sha256) throw new Error('Download checksum did not match the release digest.');
      }
      fs.renameSync(part, dest);
      updateDownload = { state: 'ready', pct: 100, path: dest, error: '', version, bytes, total: bytes, verified: true, sha256 };
      log('ok', `Update v${version} downloaded and verified.`);
      broadcast();
      return { ok: true, ...updateDownload, message: `Update v${version} downloaded and verified.` };
    } catch (e) {
      if (fd !== null) { try { fs.closeSync(fd); } catch {} }
      try { fs.rmSync(part, { force: true }); } catch {}
      const message = e?.name === 'AbortError' ? 'Update download timed out.' : String(e?.message || e || 'Update download failed.');
      updateDownload = { state: 'error', pct: 0, path: '', error: message, version, bytes: 0, total: expectedSize, verified: false };
      log('error', `Update download failed: ${message}`);
      broadcast();
      return { ok: false, error: message, download: { ...updateDownload } };
    } finally {
      clearTimeout(timer);
      updateDownloadInflight = null;
    }
  })();
  return updateDownloadInflight;
}

function runningAppBundlePath() {
  const explicit = (process.env.ADB_ANCHOR_APP_PATH || '').trim();
  if (explicit) return { target: path.resolve(explicit), explicit: true };
  const parts = SERVER_FILE.split(path.sep);
  const idx = parts.lastIndexOf('Contents');
  if (idx > 0 && parts[idx + 1] === 'Resources') {
    return { target: parts.slice(0, idx).join(path.sep), explicit: false };
  }
  return { target: '', explicit: false };
}

function findAppInDir(dir) {
  const queue = [dir];
  let guard = 0;
  while (queue.length && guard++ < 200) {
    const cur = queue.shift();
    let entries = [];
    try { entries = fs.readdirSync(cur, { withFileTypes: true }); } catch { continue; }
    for (const ent of entries) {
      if (!ent.isDirectory()) continue;
      const full = path.join(cur, ent.name);
      if (/\.app$/i.test(ent.name)) return full;
      queue.push(full);
    }
  }
  return '';
}

async function plistValue(plist, key) {
  const r = await runCommand('/usr/libexec/PlistBuddy', ['-c', `Print :${key}`, plist], 5000);
  return r.ok ? String(r.out || '').trim() : '';
}

async function installUpdate({ dryRun = false } = {}) {
  if (updating) return { ok: false, error: 'An update is already being installed.' };
  if (updateDownload.state !== 'ready' || !updateDownload.path || !fs.existsSync(updateDownload.path)) {
    return { ok: false, error: 'Download the update first.' };
  }
  if (updateState.latest && updateDownload.version && updateDownload.version !== updateState.latest) {
    return { ok: false, error: 'The downloaded update is for a different version. Download it again.' };
  }
  const zip = updateDownload.path;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'adbanchor-update-'));
  let staged = '';
  let backup = '';
  let targetInfo = runningAppBundlePath();
  const target = targetInfo.target;
  try {
    const unzip = await runCommand('/usr/bin/ditto', ['-xk', zip, tmp], 120000);
    if (!unzip.ok) throw new Error(`Could not unpack the update: ${unzip.err || 'ditto failed'}`);
    const extracted = findAppInDir(tmp);
    if (!extracted) throw new Error('The update archive does not contain an app bundle.');
    const newPlist = path.join(extracted, 'Contents', 'Info.plist');
    if (!fs.existsSync(newPlist)) throw new Error('The update app is missing its Info.plist.');
    const bundleId = await plistValue(newPlist, 'CFBundleIdentifier');
    if (bundleId !== APP_BUNDLE_ID) throw new Error(`Unexpected bundle identifier in update: ${bundleId || 'missing'}.`);
    const version = await plistValue(newPlist, 'CFBundleShortVersionString');
    if (!version || compareSemver(version, APP_VERSION) === null || compareSemver(version, APP_VERSION) <= 0) {
      throw new Error(`The downloaded app version (${version || 'missing'}) is not newer than ${APP_VERSION}.`);
    }
    if (dryRun) {
      return { ok: true, dryRun: true, version, target: target || null, sourceRun: !target, message: `Update v${version} passed verification.` };
    }
    if (!target) {
      return { ok: true, downloaded: zip, version, sourceRun: true, message: `Update v${version} is downloaded at ${zip}. Install it by replacing ADB Anchor.app with the new version.` };
    }
    if (!fs.existsSync(target)) throw new Error('The installed ADB Anchor app could not be found to replace.');
    const parent = path.dirname(target);
    const base = path.basename(target);
    staged = path.join(parent, `.${base}.new-${process.pid}`);
    backup = path.join(parent, `.${base}.old-${process.pid}-${now()}`);
    fs.rmSync(staged, { recursive: true, force: true });
    const copy = await runCommand('/usr/bin/ditto', [extracted, staged], 120000);
    if (!copy.ok) throw new Error(`Could not stage the update: ${copy.err || 'ditto failed'}`);

    // Stop background helpers before replacing the bundle. Explicit test targets leave launchd alone.
    updating = true;
    if (!targetInfo.explicit) {
      await runCommand('/bin/launchctl', ['bootout', `gui/${process.getuid()}/${APP_BUNDLE_ID}`], 4000).catch(() => {});
      await runCommand('/usr/bin/pkill', ['-x', 'adbanchor-menubar'], 2000).catch(() => {});
    }
    try {
      fs.renameSync(target, backup);
    } catch (e) {
      throw new Error(`Could not move the old app aside: ${e.message}`);
    }
    try {
      fs.renameSync(staged, target);
    } catch (e) {
      try { fs.renameSync(backup, target); } catch {}
      throw new Error(`Could not put the new app in place: ${e.message}`);
    }
    try { fs.rmSync(backup, { recursive: true, force: true }); } catch {}
    log('ok', `Update v${version} installed. Relaunching ADB Anchor…`);
    broadcast();
    const relaunchScript = targetInfo.explicit
      ? 'sleep 0.2; exec "$0" "$1"'
      : '/usr/bin/pkill -x adb-anchor >/dev/null 2>&1 || true; sleep 0.7; exec "$0" "$1"';
    const open = spawn('/bin/sh', ['-c', relaunchScript, OPEN_CMD, target], {
      detached: true,
      stdio: 'ignore',
      env: { ...process.env, HOME: os.homedir() },
    });
    open.unref();
    setTimeout(() => shutdown(0), 120);
    return { ok: true, installed: true, version, target, message: `Update v${version} installed. ADB Anchor is restarting.` };
  } catch (e) {
    if (staged) { try { fs.rmSync(staged, { recursive: true, force: true }); } catch {} }
    if (backup && target && !fs.existsSync(target) && fs.existsSync(backup)) { try { fs.renameSync(backup, target); } catch {} }
    updating = false;
    return { ok: false, error: String(e?.message || e || 'Could not install the update.') };
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
  }
}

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

// Auto-update check: ask GitHub for the latest release and only show an in-app banner.
const UPDATE_CHECK_ENABLED = process.env.ADB_ANCHOR_UPDATE_CHECK !== '0';
const RELEASES_URL = process.env.ADB_ANCHOR_RELEASES_URL || 'https://api.github.com/repos/LuqmanAsim/adb-anchor/releases/latest';
const UPDATE_INTERVAL_MS = 6 * 60 * 60 * 1000;
const UPDATE_DIR = path.join(DATA_DIR, 'updates');
const updateState = { checkedAt: null, latest: null, url: '', available: false, error: '', asset: null };
let updateInflight = null;
let updateDownload = { state: 'idle', pct: 0, path: '', error: '', version: '', bytes: 0, total: 0, verified: false };
let updateDownloadInflight = null;

function checkForUpdate(force = false) {
  if (!UPDATE_CHECK_ENABLED) return Promise.resolve(updateState);
  if (!force && updateState.checkedAt && now() - updateState.checkedAt < UPDATE_INTERVAL_MS) return Promise.resolve(updateState);
  if (updateInflight) return updateInflight;
  updateInflight = (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const res = await fetch(RELEASES_URL, {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': `ADB-Anchor/${APP_VERSION}` },
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`GitHub answered HTTP ${res.status}`);
      const data = await res.json();
      updateState.checkedAt = now();
      if (!data || data.draft || data.prerelease) {
        updateState.latest = null;
        updateState.url = '';
        updateState.available = false;
        updateState.error = '';
      } else {
        const tag = String(data.tag_name || '').trim().replace(/^v/i, '');
        const cmp = compareSemver(tag, APP_VERSION);
        const prevLatest = updateState.latest;
        updateState.latest = cmp === null ? null : tag;
        updateState.url = typeof data.html_url === 'string' ? data.html_url : '';
        updateState.available = cmp !== null && cmp > 0;
        updateState.error = cmp === null ? 'Could not understand the release tag.' : '';
        const assets = Array.isArray(data.assets) ? data.assets : [];
        const zip = assets.find((a) => /\.zip$/i.test(String(a?.name || '')) && /mac|darwin|anchor/i.test(String(a?.name || '')))
          || assets.find((a) => /\.zip$/i.test(String(a?.name || '')));
        updateState.asset = zip && typeof zip.browser_download_url === 'string' ? {
          name: String(zip.name || 'ADB-Anchor-update.zip'),
          size: Number(zip.size) || 0,
          digest: typeof zip.digest === 'string' ? zip.digest : '',
          url: zip.browser_download_url,
        } : null;
        if (prevLatest !== updateState.latest) {
          updateDownload = { state: 'idle', pct: 0, path: '', error: '', version: '', bytes: 0, total: 0, verified: false };
        }
      }
    } catch (e) {
      updateState.checkedAt = now();
      updateState.error = e?.name === 'AbortError' ? 'Update check timed out.' : String(e?.message || e || 'Update check failed.');
    } finally {
      maybeWarnUpdateReady();
      clearTimeout(timer);
      updateInflight = null;
      broadcastSoon();
    }
    return updateState;
  })();
  return updateInflight;
}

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

// ───────────────────────────── config ─────────────────────────────

const HEAL_LABELS = {
  reconnect: 'reconnect',
  restartAdb: 'restart ADB',
  refreshMdns: 'refresh mDNS',
  rePairHint: 're-pair on phone',
};

function loadConfig() {
  let existed = false;
  let raw = null;
  try {
    if (fs.existsSync(CONFIG_FILE)) {
      existed = true;
      raw = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
    }
  } catch {}
  const c = loadConfigFile(CONFIG_FILE);
  // Existing users keep their old config (which has no setupDone field): never show them the first-run checklist.
  if (existed && raw && typeof raw === 'object' && !Array.isArray(raw)
    && typeof raw.setupDone !== 'boolean' && !raw.setupDone) {
    c.setupDone = true;
  }
  return c;
}
const config = loadConfig();
if (!config.healStats) config.healStats = normalizeHealStats();
if (!Array.isArray(config.rules)) config.rules = [];
// Older configs have the autoWireless setting but no rules yet: keep that preference when seeding presets.
if (config.settings.autoWireless) {
  const usbRule = config.rules.find((r) => r.id === 'usb-wireless');
  if (usbRule && !usbRule.enabled) usbRule.enabled = true;
}

const ruleEngine = createRuleEngine({ execute: executeRuleAction });
let ruleEventSeq = 0;

/** Run every enabled rule matching a trigger; never lets a rule failure break the caller. */
function fireRules(trigger, context = {}) {
  const eventId = context.eventId || `${trigger}:${++ruleEventSeq}`;
  return ruleEngine.fire(config.rules, trigger, { ...context, eventId }).then((out) => {
    if (out?.fired?.length) {
      for (const run of out.fired) {
        log('info', `Rule “${run.name || run.id}” ran for ${trigger}.`);
      }
      broadcastSoon();
    }
    return out;
  }).catch(() => ({ fired: [] }));
}

/** Ring every linked phone that has its live stream open. Returns how many got the ring. */
function sendRingToPhones(label, rule = '', eventId = '') {
  const payload = { label: String(label || 'Phone').slice(0, 80), rule: String(rule || '').slice(0, 120), eventId: String(eventId || '') };
  let sent = 0;
  for (const client of [...mobileSseClients]) {
    if (sendMobileEvent(client, 'ring', payload)) sent++;
  }
  return sent;
}

function ringPhoneAction(body = {}) {
  const ent = body.entityId ? findEntity(body.entityId) : (config.selectedId ? findEntity(config.selectedId) : null);
  const label = ent?.name || 'Phone';
  const eventId = `ring-${++ruleEventSeq}-${now().toString(36)}`;
  const sent = sendRingToPhones(label, '', eventId);
  if (!sent) return { ok: false, error: 'No linked phone is online to ring right now.' };
  log('info', `Ringing ${label} from the Mac.`);
  return { ok: true, sent, message: `Ringing ${label}…` };
}

async function executeRuleAction(action, ctx = {}) {
  switch (action) {
    case 'wireless-on': {
      if (ctx.entityId) return ensureWireless(ctx.entityId, { auto: true });
      if (ctx.serial) return wirelessForSerial(ctx.serial, { source: 'rule' });
      return { ok: false, error: 'No phone is attached to this trigger.' };
    }
    case 'reconnect': {
      if (Array.isArray(ctx.targets)) return reconnectEndpointTargets(ctx.targets);
      if (ctx.entityId) return reconnectEntity(ctx.entityId);
      return reconnectEndpointTargets(Object.values(config.endpoints).filter((ep) => ep.enabled).map((ep) => ep.id));
    }
    case 'notify': {
      const title = ctx.title || `Rule: ${ctx.rule?.name || 'Automation'}`;
      const body = ctx.body || `${ctx.deviceName || 'Your phone'} triggered “${ctx.rule?.name || 'an automation rule'}”.`;
      const opts = { kind: ctx.kind || 'info' };
      if (ctx.deviceIp) opts.deviceIp = ctx.deviceIp;
      if (Array.isArray(ctx.actions)) opts.actions = ctx.actions;
      notify(title, body, `rule:${ctx.rule?.id || 'notify'}:${ctx.eventId || ''}`, ctx.mobileKind || 'info', opts);
      return { ok: true };
    }
    case 'ring-phone': {
      const sent = sendRingToPhones(ctx.deviceName || 'Phone', ctx.rule?.name || '', ctx.eventId || '');
      return { ok: true, sent };
    }
    case 'screenshot': {
      if (!ctx.entityId) return { ok: false, error: 'No phone is selected for the screenshot.' };
      return captureScreenshot(ctx.entityId);
    }
    default:
      return { ok: false, error: `Unknown rule action: ${action}` };
  }
}

function reconnectEndpointTargets(endpointIds) {
  const wanted = new Set(Array.isArray(endpointIds) ? endpointIds : []);
  const targets = Object.values(config.endpoints).filter((ep) => ep.enabled && wanted.has(ep.id) && !busy.has('ep:' + ep.id));
  for (const ep of targets) {
    const r = rt(ep.id);
    r.lastAttempt = now();
    r.failLogged = false;
    r.lastFailAt = 0;
    closeBridge(ep.id);
    connectEndpoint(ep.id, { auto: true }).catch(() => {});
  }
  // Refresh local bridges that are still alive so a changed Mac IP gets picked up.
  for (const [id, b] of [...bridges.entries()]) {
    const ep = config.endpoints[id];
    if (!ep || !ep.enabled || !wanted.has(id)) closeBridge(id);
  }
  return { ok: true, targets: targets.length };
}

function migrateMobileTokensAtRest() {
  if (!config.mobileTokens || typeof config.mobileTokens !== 'object') return false;
  let changed = false;
  for (const [key, rec] of Object.entries(config.mobileTokens)) {
    if (!/^[0-9a-f]{64}$/i.test(key)) {
      const hashed = hashOpaqueToken(key);
      delete config.mobileTokens[key];
      if (!config.mobileTokens[hashed]) config.mobileTokens[hashed] = rec && typeof rec === 'object' ? rec : {};
      changed = true;
    }
  }
  for (const rec of Object.values(config.mobileTokens)) {
    if (rec && typeof rec === 'object' && !rec.id) {
      rec.id = crypto.randomBytes(8).toString('hex');
      changed = true;
    }
  }
  return changed;
}

function writeTokenFile(token) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(API_TOKEN_FILE, token + '\n', { mode: 0o600 });
  try { fs.chmodSync(API_TOKEN_FILE, 0o600); } catch {}
}

function ensureApiToken() {
  let token = '';
  try { token = fs.readFileSync(API_TOKEN_FILE, 'utf8').trim(); } catch {}
  if (token && config.apiTokenHash && verifyTokenHash(token, config.apiTokenHash)) return false;
  if (token && !config.apiTokenHash) {
    config.apiTokenHash = createTokenHash(token);
    try { fs.chmodSync(API_TOKEN_FILE, 0o600); } catch {}
    return true;
  }
  token = crypto.randomBytes(32).toString('base64url');
  config.apiTokenHash = createTokenHash(token);
  writeTokenFile(token);
  return true;
}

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
    try { saveConfigFile(CONFIG_FILE, config); } catch (e) { /* ignore */ }
  }, 80);
}
function saveConfigNow() {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  try { saveConfigFile(CONFIG_FILE, config); } catch {}
}
// ───────────────────────────── launch at login ─────────────────────────────
// A per-user LaunchAgent starts server.mjs at login. RunAtLoad only: if the helper
// exits, launchd leaves it off until the next login instead of restarting it forever.

function xmlEscape(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
}

function loginAppBundlePath() {
  const targetInfo = runningAppBundlePath();
  const candidates = [
    targetInfo.target,
    path.join(__dirname, 'ADB Anchor.app'),
  ].filter(Boolean);
  for (const appPath of candidates) {
    const executable = path.join(appPath, 'Contents', 'MacOS', 'adb-anchor');
    if (fs.existsSync(executable)) return { appPath, executable };
  }
  return null;
}

function launchAgentPlist() {
  const app = loginAppBundlePath();
  const program = app
    ? ['/usr/bin/open', '-g', app.appPath, '--args', '--background']
    : [process.execPath, SERVER_FILE];
  const workingDir = app ? app.appPath : __dirname;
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
  const argsXml = program.map((arg) => `    <string>${xmlEscape(arg)}</string>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${xmlEscape(APP_BUNDLE_ID)}</string>
  <key>ProgramArguments</key>
  <array>
${argsXml}
  </array>
  <key>WorkingDirectory</key>
  <string>${xmlEscape(workingDir)}</string>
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
let lastPrimaryIp = null;
let lastSystemEventAt = 0;
let systemEventRunning = false;
let lastHelperPresenceAt = 0;
let notifications = [];
let notifySeq = 0;
let notifyMutedLogged = 0;
let lastPairingWarnDay = {};
let historyTrimmedAt = now();
let updating = false;
let wasPaused = false;
const autoWirelessTried = new Set();
let lastAutoResumeLog = 0;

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

function loadHistory() {
  try { return parseHistory(fs.readFileSync(HISTORY_FILE, 'utf8')); } catch { return []; }
}
let history = loadHistory();

function rewriteHistoryFile() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = `${HISTORY_FILE}.tmp-${process.pid}`;
    fs.writeFileSync(tmp, history.map((r) => JSON.stringify(r)).join('\n') + (history.length ? '\n' : ''));
    fs.renameSync(tmp, HISTORY_FILE);
  } catch { /* history is best-effort */ }
}
function trimHistoryNow(at = now()) {
  const before = history.length;
  history = trimHistory(history, { historyDays: config.historyDays, at });
  historyTrimmedAt = at;
  if (history.length !== before) rewriteHistoryFile();
}
trimHistoryNow();

function recordHistory(entity, kind, extra = null) {
  if (!HISTORY_KINDS.has(kind)) return;
  const event = { ts: now(), entity: String(entity || 'unknown'), kind };
  if (kind === 'agent' && extra && typeof extra === 'object') Object.assign(event, extra);
  history.push(event);
  if (history.length > 20000) trimHistoryNow();
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.appendFileSync(HISTORY_FILE, JSON.stringify(event) + '\n');
  } catch { /* history is best-effort */ }
}

function recordAgentAudit(body = {}) {
  const cleanText = (value, fallback, max) => {
    const s = typeof value === 'string' ? value.trim() : '';
    return s ? s.slice(0, max) : fallback;
  };
  const client = cleanText(body.client, 'unknown', 80);
  const tool = cleanText(body.tool, 'unknown', 80);
  const ok = body.ok === true;
  const error = ok ? '' : cleanText(body.error, 'Failed', 300);
  const msNum = Number(body.ms);
  const ms = Number.isFinite(msNum) && msNum >= 0 ? Math.round(msNum) : 0;
  const args = redactAgentArgs(tool, body.args);
  recordHistory(client, 'agent', { client, tool, args, ok, error, ms });
  log('agent', `${client} called ${tool} (${ok ? 'ok' : 'error'}, ${ms} ms)`);
  broadcastSoon();
  return { ok: true, recorded: true };
}

function computeStats(at = now()) {
  return computeStatsFrom(history, at);
}

// ───────────────────────────── shared clipboard ─────────────────────────────
// Clipboard sync stays off until the person turns it on. The helper watches the Mac pasteboard,
// the phone posts its own copies, and both read the newest 20 clips from here. Nothing is logged.

const CLIPBOARD_FILE = path.join(DATA_DIR, 'clipboard.json');
const CLIPS_DIR = path.join(DATA_DIR, 'clips');
let clipboardHistory = loadClipboardHistory();
let clipboardIdSeq = 0;

function loadClipboardHistory() {
  try {
    const raw = JSON.parse(fs.readFileSync(CLIPBOARD_FILE, 'utf8'));
    const list = Array.isArray(raw) ? raw : (Array.isArray(raw?.history) ? raw.history : []);
    const out = [];
    for (const item of list) {
      const clean = normalizeClipboardEntry(item);
      if (clean && !out.some((x) => x.id === clean.id)) out.push(clean);
    }
    return out.slice(0, CLIPBOARD_MAX);
  } catch {
    return [];
  }
}

function saveClipboardHistory() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = `${CLIPBOARD_FILE}.tmp-${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify({ history: clipboardHistory }, null, 2));
    fs.renameSync(tmp, CLIPBOARD_FILE);
  } catch { /* clipboard history is best-effort */ }
}

function newClipId() {
  clipboardIdSeq += 1;
  return `clip-${now().toString(36)}-${clipboardIdSeq.toString(36)}-${crypto.randomBytes(2).toString('hex')}`;
}

function clipboardSnapshot() {
  const enabled = config.settings.clipboardSync === true;
  const history = enabled ? clipboardHistory : [];
  return { enabled, current: history[0] || null, history };
}

function recordClipboardClip(raw, { broadcast = true } = {}) {
  if (!config.settings.clipboardSync) return null;
  const entry = normalizeClipboardEntry({
    ...raw,
    id: typeof raw.id === 'string' && raw.id ? raw.id : newClipId(),
    at: raw.at || now(),
  });
  if (!entry) return null;
  clipboardHistory = pushClipboardEntry(clipboardHistory, entry, CLIPBOARD_MAX);
  saveClipboardHistory();
  if (broadcast) broadcastClipboard(entry);
  return entry;
}

function broadcastClipboard(clip) {
  const data = JSON.stringify({ clip, current: clip ? clipboardHistory[0] || clip : clipboardHistory[0] || null });
  for (const res of clients) {
    try { res.write(`event: clipboard\ndata: ${data}\n\n`); } catch {}
  }
  mobileBroadcastEvent('clipboard', { current: clipboardHistory[0] || null, history: clipboardHistory });
  mobileBroadcastSoon();
  broadcastSoon();
}

function clipboardClear() {
  clipboardHistory = [];
  saveClipboardHistory();
  pruneClipboardFiles();
  broadcastClipboard(null);
  return { ok: true, enabled: config.settings.clipboardSync === true, current: null, history: [] };
}

/** Drop clip image files that fell out of history, then trim the oldest images to stay under 20 MB. */
function pruneClipboardFiles() {
  const keep = new Set();
  for (const clip of clipboardHistory) {
    if (clip.kind === 'image' && clip.file) keep.add(clip.file);
  }
  try {
    fs.mkdirSync(CLIPS_DIR, { recursive: true });
    for (const name of fs.readdirSync(CLIPS_DIR)) {
      if (!keep.has(name)) {
        try { fs.rmSync(path.join(CLIPS_DIR, name), { force: true }); } catch {}
      }
    }
  } catch {}
  const totalBytes = () => {
    let bytes = 0;
    for (const name of keep) {
      try { bytes += fs.statSync(path.join(CLIPS_DIR, name)).size; } catch {}
    }
    return bytes;
  };
  let changed = false;
  while (totalBytes() > CLIP_STORE_MAX_BYTES) {
    let oldest = -1;
    for (let i = clipboardHistory.length - 1; i >= 0; i--) {
      if (clipboardHistory[i].kind === 'image') { oldest = i; break; }
    }
    if (oldest < 0) break;
    const entry = clipboardHistory[oldest];
    clipboardHistory = clipboardHistory.filter((_, i) => i !== oldest);
    if (entry.file) {
      keep.delete(entry.file);
      try { fs.rmSync(path.join(CLIPS_DIR, entry.file), { force: true }); } catch {}
    }
    changed = true;
  }
  if (changed) saveClipboardHistory();
}

function findImageClip(id) {
  if (!id) return null;
  const clip = clipboardHistory.find((c) => c.id === id && c.kind === 'image' && c.file);
  return clip && config.settings.clipboardSync ? clip : null;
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
const HELPER_PRESENCE_TTL_MS = 25000;
const NOTIFICATIONS_MAX = 30;

// A short ring of connection events for the phone app. Phones can receive them instantly
// over /m/events (SSE), or pick them up from /m/state when they poll instead.
const MOBILE_ALERTS_MAX = 30;
const mobileAlerts = [];
let mobileAlertSeq = 0;
const mobileSseClients = new Set();
let mobileStateTimer = null;

function sendMobileEvent(client, event, data) {
  try {
    client.res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    return true;
  } catch {
    dropMobileSseClient(client);
    return false;
  }
}
function dropMobileSseClient(client) {
  if (client.keepAlive) clearInterval(client.keepAlive);
  mobileSseClients.delete(client);
  try { client.res.end(); } catch {}
}
function mobileBroadcastEvent(event, data) {
  for (const client of [...mobileSseClients]) sendMobileEvent(client, event, data);
}
function mobileBroadcastSoon() {
  if (!mobileSseClients.size || mobileStateTimer) return;
  mobileStateTimer = setTimeout(() => {
    mobileStateTimer = null;
    if (mobileSseClients.size) mobileBroadcastEvent('state', mobileState());
  }, 250);
}
function closeMobileSseClients(tokenHash, event = 'link-revoked') {
  for (const client of [...mobileSseClients]) {
    if (tokenHash && client.token !== tokenHash) continue;
    sendMobileEvent(client, event, { ok: true });
    dropMobileSseClient(client);
  }
}
function pushMobileAlert(kind, title, body) {
  const alert = {
    id: ++mobileAlertSeq,
    ts: now(),
    kind: String(kind || 'info'),
    title: String(title || ''),
    body: String(body || ''),
  };
  mobileAlerts.push(alert);
  if (mobileAlerts.length > MOBILE_ALERTS_MAX) mobileAlerts.splice(0, mobileAlerts.length - MOBILE_ALERTS_MAX);
  mobileBroadcastEvent('alert', alert);
  broadcastSoon();
}

function helperPresent() {
  return lastHelperPresenceAt > 0 && now() - lastHelperPresenceAt < HELPER_PRESENCE_TTL_MS;
}
function notificationsMuted(at = now()) {
  const until = Number(config.settings.notificationsMutedUntil) || 0;
  return until > at;
}
function notifyKind(kind) {
  const k = String(kind || 'info');
  if (k === 'heal') return 'healed';
  return k;
}
function actionsForNotification(kind) {
  switch (kind) {
    case 'drop': return ['reconnect'];
    case 'healed': return ['mute'];
    case 'pairing-expiry': return ['keep-pairing'];
    case 'update-ready': return ['install'];
    case 'fail': return ['reconnect'];
    default: return [];
  }
}
function pushHelperNotification(kind, title, body, actions, deviceIp, muted = false, extra = null) {
  const item = {
    id: ++notifySeq,
    ts: now(),
    kind: String(kind || 'info'),
    title: String(title || ''),
    body: String(body || ''),
    actions: actions || actionsForNotification(kind),
  };
  if (deviceIp) item.deviceIp = String(deviceIp);
  if (muted) item.muted = true;
  if (extra && typeof extra === 'object') {
    for (const [key, value] of Object.entries(extra)) {
      if (value !== undefined && value !== null && value !== '') item[key] = value;
    }
  }
  notifications.push(item);
  if (notifications.length > NOTIFICATIONS_MAX) notifications.splice(0, notifications.length - NOTIFICATIONS_MAX);
  return item;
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

function notify(title, body = '', key = `${title}\n${body}`, mobileKind = '', opts = {}) {
  const t = now();
  if (isPaused(config.settings, t)) return;
  if (t - (notifyLast.get(key) || 0) < NOTIFY_THROTTLE_MS) return;
  notifyLast.set(key, t);
  if (notifyLast.size > 200) {
    for (const [k, at] of notifyLast) if (t - at > NOTIFY_THROTTLE_MS) notifyLast.delete(k);
  }
  const kind = notifyKind(opts.kind || mobileKind || 'info');
  const actionSet = Array.isArray(opts.actions) ? opts.actions : actionsForNotification(kind);
  const muted = notificationsMuted(t) || !config.settings.notify;
  if (mobileKind) pushMobileAlert(mobileKind, title, body);
  const helperMuted = notificationsMuted(t) || !config.settings.notify;
  pushHelperNotification(kind, title, body, actionSet, opts.deviceIp || '', helperMuted);
  if (!helperMuted && !helperPresent()) showMacNotification(title, body);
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
  'echo @@S', 'getprop ro.serialno',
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
      hardwareSerial: ((sec.S || []).join('').trim() || null),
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

function entityKeys(e) {
  const keys = [];
  const add = (k) => { const v = typeof k === 'string' ? k.trim() : ''; if (v && !keys.includes(v)) keys.push(v); };
  for (const d of rawDevices) {
    const matches = (e.wired && d.serial === e.wired.serial)
      || (e.endpoint && (d.serial === `${e.endpoint.host}:${e.endpoint.port}` || (bridges.get(e.endpoint.id) && d.serial === `127.0.0.1:${bridges.get(e.endpoint.id).port}`)))
      || (e.network || []).some((n) => n.serial === d.serial);
    if (matches) add(serialMeta.get(d.serial)?.info?.hardwareSerial);
  }
  if (e.wired) add(e.wired.serial);
  for (const n of e.network || []) add(serialMeta.get(n.serial)?.info?.hardwareSerial);
  for (const [serial, meta] of serialMeta) {
    const aid = meta?.info?.androidId;
    if (aid && (e.androidId === aid || (e.id === 'dev:' + aid))) add(meta.info.hardwareSerial);
    if (e.endpoint && serial === `${e.endpoint.host}:${e.endpoint.port}`) add(meta?.info?.hardwareSerial);
  }
  if (e.endpoint && e.endpoint.serial) add(e.endpoint.serial);
  if (e.id) add(e.id);
  return keys;
}

function buildEntities() {
  const entities = buildEntitiesFrom({ rawDevices, serialMeta, endpoints: config.endpoints, bridges, busy, save: saveConfig });
  for (const e of entities) {
    const keys = entityKeys(e);
    const prefs = devicePrefsFor(config.devices, keys);
    if (prefs?.nickname) e.nickname = prefs.nickname;
    e.deviceKey = resolveDeviceKey({ hardwareSerial: keys.find((k) => serialMeta.get(k)?.info?.hardwareSerial === k), adbSerial: keys[0] });
  }
  return entities;
}

function findEntity(entityId) {
  return buildEntities().find((e) => e.id === entityId) || null;
}

function pairingForEntity(e) {
  const ep = e.endpoint;
  const rec = ep ? config.pairing?.[ep.id] : null;
  if (!rec) return null;
  const expiresInDays = rec.neverExpires || !rec.expiresAt ? null : pairingExpiresInDays(rec.expiresAt, now());
  return { expiresAt: rec.expiresAt || null, expiresInDays, neverExpires: !!rec.neverExpires, checkedAt: rec.at || null };
}
function connectionSerialFor(ep, e) {
  const owned = ownedSerials(ep);
  const d = rawDevices.find((x) => owned.includes(x.serial) && x.state === 'device');
  if (d) return d.serial;
  const direct = `${ep.host}:${ep.port}`;
  if (rawDevices.some((x) => x.serial === direct && x.state === 'device')) return direct;
  return owned[0];
}
async function refreshPairingForEndpoint(ep) {
  const serial = connectionSerialFor(ep);
  if (!serial) return null;
  const r = await adb(['-s', serial, 'shell', 'settings', 'get', 'global', 'adb_allowed_connection_time'], 5000);
  const ms = r.ok ? parseAllowedConnectionTime(r.out) : null;
  if (ms === null) return null;
  if (config.settings.keepPairing && ms > 0) {
    await adb(['-s', serial, 'shell', 'settings', 'put', 'global', 'adb_allowed_connection_time', '0'], 5000);
    config.pairing[ep.id] = { at: now(), allowedMs: 0, expiresAt: null, neverExpires: true };
  } else {
    const info = pairingInfoFromMs(ms, now());
    config.pairing[ep.id] = { at: now(), allowedMs: info.allowedMs, expiresAt: info.expiresAt, neverExpires: info.neverExpires };
  }
  const rec = config.pairing[ep.id];
  if (rec.expiresAt) {
    const days = pairingExpiresInDays(rec.expiresAt, now());
    const dayKey = `${ep.id}:${new Date(rec.expiresAt).toISOString().slice(0, 10)}`;
    if (days !== null && days <= 3 && !lastPairingWarnDay[ep.id]) {
      lastPairingWarnDay[ep.id] = dayKey;
      log('warn', `Wireless pairing expires in ${Math.max(0, days)} day${days === 1 ? '' : 's'} for ${ep.name || ep.host}.`);
      notify('Wireless pairing expires soon', `ADB Anchor's wireless pairing with ${ep.name || ep.host} expires in ${Math.max(0, days)} day${days === 1 ? '' : 's'}.`, `pairing-expiry:${ep.id}:${dayKey}`, 'pairing-expiry', {
        kind: 'pairing-expiry', actions: ['keep-pairing'], deviceIp: ep.host,
      });
    }
  }
  saveConfig();
  broadcastSoon();
  return config.pairing[ep.id];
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

function endpointSerialAliases(ep) {
  const aliases = [];
  const add = (v) => { const x = String(v || '').trim(); if (x && !aliases.includes(x)) aliases.push(x); };
  add(ep.androidId); add(ep.name);
  for (const [serial, meta] of serialMeta) {
    const info = meta?.info;
    if (!info) continue;
    if (serial === `${ep.host}:${ep.port}` || (info.androidId && info.androidId === ep.androidId) || (ep.name && nameFromInfo(info) === ep.name)) {
      add(info.hardwareSerial);
    }
  }
  return aliases;
}
function findMdnsConnectService(ep, services) {
  const connect = (services || []).filter((s) => s.type === 'connect');
  const sameHost = connect.filter((s) => s.host === ep.host);
  if (sameHost.length) return sameHost[0];
  const aliases = endpointSerialAliases(ep);
  for (const s of connect) {
    const inst = String(s.instance || '');
    if (aliases.some((a) => a.length >= 3 && inst.toLowerCase().includes(a.toLowerCase()))) return s;
  }
  return null;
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

function diagnoseGlobal(entities) {
  return diagnoseGlobalCore({
    adbFound, adbVersion, serverOk, serverError, entities,
    serverOwner: diagnosisFacts.serverOwner,
    mdns: diagnosisFacts.mdns,
  });
}

function diagnoseDevice(e, mdnsServices) {
  return diagnoseDeviceCore(e, mdnsServices, {
    endpoints: config.endpoints,
    getReach: (id) => diagnosisFacts.reach.get(id),
    failForEndpoint: (id) => rt(id),
    now,
  });
}

function diagnose(entities = buildEntities()) {
  const mdnsServices = adbFound && serverOk ? diagnosisFacts.mdns.services : [];
  const global = diagnoseGlobal(entities);
  const devices = {};
  for (const e of entities) {
    const d = diagnoseDevice(e, mdnsServices);
    const pair = pairingForEntity(e);
    if (pair && pair.expiresInDays !== null && pair.expiresInDays !== undefined && pair.expiresInDays <= 3 && e.endpoint?.enabled) {
      d.causes.push({
        code: 'pairing-expiry', severity: 'warn', title: 'Wireless pairing expires soon',
        detail: pair.expiresInDays <= 0
          ? 'Wireless debugging pairing has expired. Re-pair the phone, or turn on “Keep pairing” before it expires.'
          : `Wireless pairing expires in ${pair.expiresInDays} day${pair.expiresInDays === 1 ? '' : 's'}. Turn on “Keep pairing” to stop it expiring.`,
      });
      d.ok = false;
    }
    if (pair && pair.expiresInDays !== null && pair.expiresInDays !== undefined) e.pairing = pair;
    devices[e.id] = d;
  }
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
    let mdnsTried = false;
    for (let attempt = 0; attempt < 2; attempt++) {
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
      // The wireless debugging port changes every time the phone restarts wireless debugging.
      // Ask mDNS once; if it advertises a new port for this phone, save it and retry once.
      if (!mdnsTried) {
        mdnsTried = true;
        const refreshed = await refreshMdnsForEndpoint(ep);
        if (refreshed.changed) {
          r.portChanged = `${ep.host}:${ep.port}`;
          closeBridge(ep.id);
          continue;
        }
      }
      if (!r.failLogged) {
        r.failLogged = true;
        r.lastFailAt = now();
        recordHistory(`ep:${ep.id}`, 'fail');
        log('warn', `Couldn't reach ${ep.name || ep.host} at ${ep.host}:${ep.port}. Is the phone on the same Wi-Fi with wireless debugging on?`);
        notify('Phone unreachable', `Couldn't reach ${ep.name || ep.host} at ${ep.host}:${ep.port}.`, `fail:wifi:${ep.id}`, 'fail', { kind: 'fail', actions: ['reconnect'], deviceIp: ep.host });
      }
      return { ok: false, error: `Couldn't reach the phone at ${ep.host}:${ep.port}. Make sure it's on the same Wi-Fi and wireless debugging is still on.` };
    }
    return { ok: false, error: `Couldn't reach the phone at ${ep.host}:${ep.port}.` };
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
    notify('Phone healed', `${ep.name || ep.host} is back online over Wi-Fi.`, `heal:wifi:${ep.id}`, 'heal', { kind: 'healed', actions: ['mute'], deviceIp: ep.host });
    fireRules('device-healed', { entityId: `ep:${ep.id}`, deviceName: ep.name || ep.host, deviceIp: ep.host });
  } else {
    recordHistory(`ep:${ep.id}`, 'connect');
    log('ok', `Wi-Fi connected — ${ep.name || ep.host} (${ep.host}:${ep.port})`);
    notify('Phone connected', `${ep.name || ep.host} connected over Wi-Fi.`, `connect:wifi:${ep.id}`, 'connect', { kind: 'connect', deviceIp: ep.host });
  }
  if (r.portChanged) {
    log('ok', `Port changed — reconnected to ${r.portChanged}`);
    r.portChanged = '';
  }
  await refreshPairingForEndpoint(ep).catch(() => {});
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

async function wirelessOn(entityId, opts = {}) {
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
  const svc = findMdnsConnectService(ep, services);
  if (svc && (svc.port !== ep.port || (svc.host && svc.host !== ep.host))) {
    ep.host = svc.host || ep.host;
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
  if (isPaused(config.settings, now())) return false;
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
  if (guard.running || isPaused(config.settings, now())) return;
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
  if (ticking || updating) return false;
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
    const pausedNow = isPaused(config.settings, now());
    if (wasPaused && !pausedNow) {
      wasPaused = false;
      log('ok', 'Watching resumed — checking devices');
      fastRecover('resume').catch(() => {});
    }
    wasPaused = pausedNow;
    const ipNow = primaryLanAddress();
    if (lastPrimaryIp === null) lastPrimaryIp = ipNow;
    else if (ipNow !== lastPrimaryIp) {
      lastPrimaryIp = ipNow;
      if (now() - lastSystemEventAt >= 5000) fastRecover('network-change').catch(() => {});
    }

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
            notify('Phone healed', `${name} reconnected via USB.`, `heal:wired:${s}`, 'heal', { kind: 'healed', actions: ['mute'] });
            if (guard.lastStep) {
              recordHealWin(guard.lastStep, guard.lastCause || 'Phone is plugged in but ADB lost it');
              log('ok', `${name}: ${HEAL_LABELS[guard.lastStep]} worked — back online.`);
            }
            fireRules('device-healed', { serial: s, deviceName: name });
          } else {
            recordHistory(`usb:${s}`, 'connect');
            notify('Phone connected', `${name} connected via USB.`, `connect:wired:${s}`, 'connect', { kind: 'connect' });
            fireRules('usb-connected', { serial: s, deviceName: name });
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
          fireRules('device-dropped', {
            serial: s,
            deviceName: name,
            title: 'Phone disconnected',
            body: `${name} was unplugged from USB.`,
            mobileKind: 'drop',
            kind: 'drop',
            actions: ['reconnect'],
          });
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
            if (guard.attempts < 3) { if (!isPaused(config.settings, now())) scheduleWiredGuard(); }
            else {
              const key = present.join(',');
              if (guard.warnedFor !== key) {
                guard.warnedFor = key;
                for (const s of present) recordHistory(`usb:${s}`, 'fail');
                const cause = 'Phone is plugged in but ADB lost it';
                recordHealAttempt('rePairHint', cause);
                log('warn', `Couldn’t reconnect the phone automatically — cause looks like “${cause}”. Next step: re-pair on the phone (or try another USB cable or port, or unplug and plug the phone back in).`);
                notify('Couldn’t reconnect phone', 'ADB keeps losing the phone even though it is plugged in. Try another USB cable or port, or pair it again.', `giveup:wired:${key}`, 'fail', { kind: 'fail', actions: ['reconnect'] });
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
          fireRules('device-dropped', {
            entityId: `ep:${ep.id}`,
            deviceName: ep.name || ep.host,
            title: 'Phone dropped',
            body: `${ep.name || ep.host} dropped off Wi-Fi. Reconnecting…`,
            mobileKind: 'drop',
            kind: 'drop',
            actions: ['reconnect'],
            deviceIp: ep.host,
          });
        } else if (!r2.lookLogged) { r2.lookLogged = true; log('info', `Looking for ${ep.name || ep.host} over Wi-Fi…`); }
      }
      if (r2.miss >= 2 && !busy.has('ep:' + ep.id) && now() - r2.lastAttempt > 4500) {
        if (isPaused(config.settings, now())) continue;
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

async function fastRecover(event = 'network-change') {
  const t = now();
  if (t - lastSystemEventAt < 5000) return { ok: true, throttled: true };
  lastSystemEventAt = t;
  lastPrimaryIp = primaryLanAddress();
  const paused = isPaused(config.settings, t);
  if (event === 'wake') log('info', 'Woke from sleep — checking device');
  else log('info', 'Network changed — re-dialling');
  if (paused) return { ok: true, paused: true };
  await refreshMdnsFactsNow().catch(() => {});
  const targets = Object.values(config.endpoints).filter((ep) => ep.enabled && !busy.has('ep:' + ep.id));
  const out = await fireRules('network-changed', { event, targets: targets.map((ep) => ep.id) });
  if (targets.length && !out?.fired?.length) {
    // No rule handled the network change (for example the preset was turned off).
    log('info', 'Network changed — no reconnect rule is on, so nothing was re-dialled.');
  }
  tick().catch(() => {});
  return { ok: true, event, targets: targets.length };
}

async function handleSystemEvent(event) {
  const ev = event === 'wake' ? 'wake' : 'network-change';
  return fastRecover(ev);
}

async function wirelessForSerial(serial, opts = {}) {
  if (!serial || autoWirelessTried.has(serial)) return { ok: false, skipped: true };
  const ent = buildEntities().find((e) => e.wired?.serial === serial && e.wired?.state === 'device' && !e.endpoint && e.kind === 'phone');
  if (!ent) return { ok: false, error: 'No USB phone is attached for this trigger.' };
  autoWirelessTried.add(serial);
  try {
    const res = await ensureWireless(ent.id, { auto: true });
    if (!res.ok) {
      log('warn', `Auto-wireless didn’t start for ${ent.name}: ${res.error || 'the phone refused'}. Staying on USB.`);
    } else {
      log('info', `Auto-wireless: ${ent.name} is also reachable over Wi-Fi.`);
    }
    return res;
  } catch (e) {
    log('warn', `Auto-wireless didn’t start for ${ent.name}: ${e?.message || 'unknown error'}. Staying on USB.`);
    return { ok: false, error: e?.message || 'Auto-wireless failed.' };
  }
}

function maybeAutoWirelessForSerial(serial) {
  if (!config.settings.autoWireless || !serial) return;
  wirelessForSerial(serial, { source: 'setting' }).catch(() => {});
}

async function ensureWireless(entityId, opts = {}) {
  return wirelessOn(entityId, opts);
}

function deviceKeyForEntity(ent) {
  const keys = entityKeys(ent).filter((k) => !k.startsWith('dev:') && !k.startsWith('ep:') && !k.startsWith('usb:') && !/^\d+\.\d+\.\d+\.\d+:\d+$/.test(k) && k !== '127.0.0.1');
  for (const k of keys) {
    for (const meta of serialMeta.values()) if (meta?.info?.hardwareSerial === k) return k;
  }
  if (ent.wired?.serial) return ent.wired.serial;
  for (const d of rawDevices) if (d.serial === `${ent.endpoint?.host}:${ent.endpoint?.port}`) return serialMeta.get(d.serial)?.info?.hardwareSerial || d.serial;
  return entityKeys(ent)[0] || ent.id;
}

async function renameDevice(entityId, rawNickname) {
  const ent = findEntity(entityId);
  if (!ent) return { ok: false, error: 'That device is no longer here.' };
  if (rawNickname !== null && rawNickname !== undefined && typeof rawNickname !== 'string') return { ok: false, error: 'Nickname must be text.' };
  const nickname = String(rawNickname || '').trim().slice(0, 60);
  const key = deviceKeyForEntity(ent);
  if (!config.devices || typeof config.devices !== 'object') config.devices = {};
  if (nickname) {
    config.devices[key] = { ...(config.devices[key] || {}), nickname };
  } else if (config.devices[key]) {
    delete config.devices[key].nickname;
    if (!Object.keys(config.devices[key]).length) delete config.devices[key];
  }
  saveConfigNow();
  log('info', nickname ? `Renamed ${ent.name} to ${nickname}.` : `Removed nickname for ${ent.name}.`);
  broadcastSoon();
  return { ok: true, nickname, key, message: nickname ? `Saved nickname ${nickname}.` : 'Nickname removed.' };
}

async function watchPause(minutes, force = false) {
  const mins = Number(minutes);
  if (!force && (!Number.isFinite(mins) || mins <= 0)) return { ok: false, error: 'Pause minutes must be a positive number.' };
  const m = Math.max(1, Math.min(1440, Math.round(mins || 30)));
  const until = force ? 0 : now() + m * 60000;
  config.settings.pausedUntil = until;
  saveConfigNow();
  broadcastSoon();
  if (!force) {
    wasPaused = true;
    log('info', `Watching paused for ${m} minute${m === 1 ? '' : 's'}. Connections stay visible, but ADB Anchor won’t heal or notify.`);
    return { ok: true, pausedUntil: until, minutes: m, message: `Watching paused for ${m} min.` };
  }
  wasPaused = false;
  log('info', 'Watching resumed.');
  return { ok: true, pausedUntil: 0, message: 'Watching resumed.' };
}

function watchResume() {
  return watchPause(0, true);
}

function maybeWarnUpdateReady() {
  if (!updateState.available || !updateState.latest) return;
  notify(`Update ready: v${updateState.latest}`, 'A new version of ADB Anchor is available.', `update-ready:${updateState.latest}`, '', {
    kind: 'update-ready', actions: ['install'],
  });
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
let fileTransfer = { state: 'idle', name: '', pct: 0, bytes: 0, total: 0, entityId: null, error: '', message: '', at: 0 };

// Phone notifications forwarded by the companion app. Memory only: last 50, nothing written to disk.
const PHONE_NOTIF_MAX = 50;
const phoneNotifications = [];
let phoneNotifSeq = 0;

function cleanNotifText(value, max) {
  return typeof value === 'string' ? value.replace(/\r/g, '').trim().slice(0, max) : '';
}

function emitPhoneNotif(payload) {
  mobileBroadcastEvent('phone-notif', payload);
  for (const res of clients) {
    try { res.write(`event: phone-notif\ndata: ${JSON.stringify(payload)}\n\n`); } catch {}
  }
  broadcastSoon();
}

// Last volume/brightness the Mac set per device (0–100), mirrored back to the phone through /m/state.
const phoneControls = new Map();
function setPhoneControl(entityId, patch) {
  if (!entityId) return;
  const cur = phoneControls.get(entityId) || { volume: null, brightness: null, at: 0 };
  phoneControls.set(entityId, { ...cur, ...patch, at: now() });
}
function controlsFor(entityId) {
  const cur = phoneControls.get(entityId) || {};
  return {
    volume: typeof cur.volume === 'number' ? cur.volume : null,
    brightness: typeof cur.brightness === 'number' ? cur.brightness : null,
  };
}

function postPhoneNotification(body) {
  const pkg = normalizePackageName(body.package);
  if (!pkg) return { ok: false, error: 'A notification needs an Android package name.' };
  if (pkg === MOBILE_APP_ID) return { ok: true, skipped: true };
  const title = cleanNotifText(body.title, 300);
  const text = cleanNotifText(body.text, 2000);
  if (!title && !text) return { ok: true, skipped: true };
  const key = cleanNotifText(body.key, 300) || `${pkg}:${title}:${text}`.slice(0, 300);
  const replyIndexNum = Number(body.replyIndex);
  const entry = {
    id: ++phoneNotifSeq,
    key,
    package: pkg,
    appLabel: cleanNotifText(body.appLabel, 100) || pkg,
    title,
    text,
    when: Number.isFinite(Number(body.when)) && Number(body.when) > 0 ? Math.round(Number(body.when)) : now(),
    category: cleanNotifText(body.category, 60),
    ongoing: body.ongoing === true,
    isClearable: body.isClearable !== false,
    hasReply: body.hasReply === true,
    isReply: body.isReply === true,
    conversation: cleanNotifText(body.conversation, 120),
    replyIndex: Number.isFinite(replyIndexNum) && replyIndexNum >= 0 ? Math.round(replyIndexNum) : null,
    replyLabel: cleanNotifText(body.replyLabel, 60),
    at: now(),
  };
  const idx = phoneNotifications.findIndex((n) => n.key === key);
  if (idx >= 0) phoneNotifications.splice(idx, 1);
  phoneNotifications.unshift(entry);
  if (phoneNotifications.length > PHONE_NOTIF_MAX) phoneNotifications.length = PHONE_NOTIF_MAX;
  notifyPhoneEntry(entry);
  emitPhoneNotif({ action: 'post', notification: entry });
  return { ok: true, notification: entry };
}

function notifyPhoneEntry(entry) {
  if (!entry) return;
  if (!config.settings.notify) return;
  if (config.settings.mutedApps.includes(entry.package)) return;
  const t = now();
  if (isPaused(config.settings, t) || notificationsMuted(t)) return;
  const code = findOtpCode(entry.text, entry.title);
  const actions = [];
  if (code) actions.push('copy-code');
  if (entry.hasReply) actions.push('reply');
  const extra = {
    appLabel: entry.appLabel,
    package: entry.package,
    notificationKey: entry.key,
    ...(code ? { code } : {}),
    ...(entry.hasReply ? { hasReply: true } : {}),
    ...(Number.isFinite(entry.replyIndex) ? { replyIndex: entry.replyIndex } : {}),
    ...(entry.replyLabel ? { replyLabel: entry.replyLabel } : {}),
    ...(entry.conversation ? { conversation: entry.conversation } : {}),
    ...(entry.isReply ? { isReply: true } : {}),
  };
  pushHelperNotification('phone-notification', entry.title || entry.appLabel, entry.text, actions, '', false, extra);
  if (!helperPresent()) {
    const title = entry.appLabel ? `${entry.appLabel}: ${entry.title || entry.text}` : (entry.title || 'Phone notification');
    showMacNotification(title, entry.text);
  }
  postWebhook(entry.title || entry.appLabel, entry.text);
}

function removePhoneNotification(rawKey) {
  const key = cleanNotifText(rawKey, 300);
  let removed = false;
  for (let i = phoneNotifications.length - 1; i >= 0; i--) {
    if (phoneNotifications[i].key === key) {
      phoneNotifications.splice(i, 1);
      removed = true;
    }
  }
  if (removed) emitPhoneNotif({ action: 'remove', key });
  return { ok: true, removed };
}

// Replies typed on the Mac travel to the phone over SSE; the phone sends the result back.
const pendingReplies = new Map();
let replySeq = 0;

function startPhoneReply(body = {}) {
  const text = typeof body.text === 'string' ? body.text.trim() : '';
  if (!text) return { ok: false, error: 'Type a reply first.' };
  if (text.length > 2000) return { ok: false, error: 'That reply is too long (2,000 characters max).' };
  if (!mobileSseClients.size) return { ok: false, error: 'No linked phone is online to receive that reply right now.' };
  const key = cleanNotifText(body.key || body.notificationKey, 300);
  if (!key) return { ok: false, error: 'This notification can’t be replied to.' };
  const indexNum = Number(body.index);
  const index = Number.isFinite(indexNum) && indexNum >= 0 ? Math.round(indexNum) : 0;
  const entry = phoneNotifications.find((n) => n.key === key) || null;
  const appLabel = entry?.appLabel || cleanNotifText(body.appLabel, 100) || 'your phone';
  const requestId = `reply-${++replySeq}-${now().toString(36)}`;
  const timer = setTimeout(() => {
    if (!pendingReplies.has(requestId)) return;
    pendingReplies.delete(requestId);
    pushHelperNotification('phone-reply-failed', `Couldn’t reply to ${appLabel}`, 'Your phone didn’t answer in time.', [], '', false, { appLabel, ...(entry?.package ? { package: entry.package } : {}) });
    log('warn', `Couldn’t reply to ${appLabel}: the phone didn’t answer in time.`);
    broadcastSoon();
  }, 15000);
  if (timer.unref) timer.unref();
  pendingReplies.set(requestId, { appLabel, key, packageName: entry?.package || '', timer, at: now() });
  mobileBroadcastEvent('reply-request', { requestId, key, index, text });
  return { ok: true, queued: true, requestId, message: `Sending reply to ${appLabel}…` };
}

function settlePhoneReply(body = {}) {
  const requestId = cleanNotifText(body.requestId, 100);
  const pending = pendingReplies.get(requestId);
  if (!pending) return { ok: true, ignored: true };
  pendingReplies.delete(requestId);
  clearTimeout(pending.timer);
  if (body.ok === true) {
    log('ok', `Replied to ${pending.appLabel} from the Mac.`);
  } else {
    const reason = cleanNotifText(body.error, 200) || 'The notification doesn’t accept replies anymore.';
    log('warn', `Couldn’t reply to ${pending.appLabel}: ${reason}`);
    pushHelperNotification('phone-reply-failed', `Couldn’t reply to ${pending.appLabel}`, reason, [], '', false, { appLabel: pending.appLabel, ...(pending.packageName ? { package: pending.packageName } : {}) });
  }
  broadcastSoon();
  return { ok: true, applied: true };
}

// "Unlock phone" is gated by the allowRemoteUnlock setting and a fresh nonce per request.
// The phone only ever reports back whether its own keyguard accepted the dismissal — the PIN stays on the phone.
const UNLOCK_TTL_MS = 30000;
let pendingUnlock = null;

function clearPendingUnlock() {
  if (pendingUnlock?.timer) clearTimeout(pendingUnlock.timer);
  pendingUnlock = null;
}

function unlockPhoneAction() {
  if (!config.settings.allowRemoteUnlock) {
    return { ok: false, error: 'Unlocking from this Mac is turned off. Turn it on in Settings first.' };
  }
  if (!mobileSseClients.size) return { ok: false, error: 'No linked phone is online to unlock right now.' };
  clearPendingUnlock();
  const nonce = crypto.randomBytes(12).toString('hex');
  const timer = setTimeout(() => {
    if (pendingUnlock?.nonce !== nonce) return;
    pendingUnlock = null;
    log('warn', 'The unlock request timed out.');
    broadcastSoon();
  }, UNLOCK_TTL_MS);
  if (timer.unref) timer.unref();
  pendingUnlock = { nonce, timer, at: now() };
  mobileBroadcastEvent('unlock-request', { nonce, macName: macName() });
  log('info', 'Sent an unlock request to the phone.');
  broadcastSoon();
  return { ok: true, message: 'Unlock request sent to your phone.' };
}

function settleUnlockResult(body = {}) {
  const nonce = typeof body.nonce === 'string' ? body.nonce : '';
  if (!pendingUnlock || !nonce || nonce !== pendingUnlock.nonce) return { ok: true, ignored: true };
  clearPendingUnlock();
  if (body.ok === true) log('ok', 'Phone unlocked from the Mac.');
  else log('warn', 'Unlock was cancelled on the phone.');
  broadcastSoon();
  return { ok: true, applied: true };
}

function setFileTransfer(patch) {
  fileTransfer = { ...fileTransfer, ...patch, at: now() };
  broadcastSoon();
}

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
  const paused = isPaused(config.settings, now());
  for (const e of entities) {
    const pair = pairingForEntity(e);
    if (pair) e.pairing = pair;
  }
  const selEntity = entities.find((e) => e.id === selectedId) || null;
  let topPairing = selEntity?.pairing || null;
  let topPairingEntityId = selEntity?.id || selectedId || null;
  if (!topPairing) {
    for (const e of entities) if (e.pairing && e.pairing.expiresInDays !== null) { topPairing = e.pairing; topPairingEntityId = e.id; break; }
  }
  if (!topPairing) topPairing = { expiresAt: null, expiresInDays: null, neverExpires: false };
  topPairing = { ...topPairing, entityId: topPairingEntityId };
  return {
    schemaVersion: SNAPSHOT_SCHEMA_VERSION,
    app: 'adb-anchor',
    version: APP_VERSION,
    adb: { found: adbFound, version: adbVersion, serverOk, error: serverError },
    entities,
    selectedId,
    logs: logs.slice(-60),
    mobile: mobileInfo(),
    settings: { ...config.settings },
    paused,
    pausedUntil: paused ? config.settings.pausedUntil : 0,
    notificationsMuted: notificationsMuted(),
    notificationsMutedUntil: notificationsMuted() ? config.settings.notificationsMutedUntil : 0,
    pairing: topPairing,
    notifications: notifications.slice(-30),
    mobilePhoneNotifications: phoneNotifications,
    helper: { present: helperPresent(), lastSeenAt: lastHelperPresenceAt || null },
    setupDone: !!config.setupDone,
    historyDays: config.historyDays,
    clipboard: clipboardSnapshot(),
    controls: controlsFor(config.selectedId),
    rules: config.rules,
    stats: computeStats(),
    diagnosis: diagnose(entities),
    healStats: config.healStats,
    recordings: [...recordings.values()].map((r) => ({ entityId: r.entityId, startedAt: r.startedAt })),
    scrcpy: { found: !!SCRCPY },
    fileTransfer: { ...fileTransfer },
    update: { enabled: UPDATE_CHECK_ENABLED, ...updateState, download: { ...updateDownload } },
  };
}
function broadcastSoon() {
  mobileBroadcastSoon();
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

function buildDiagnostics() {
  const snap = snapshot();
  const bundle = {
    generatedAt: new Date().toISOString(),
    app: { name: 'ADB Anchor', version: APP_VERSION, schemaVersion: SNAPSHOT_SCHEMA_VERSION },
    os: { platform: process.platform, release: os.release(), arch: os.arch(), version: os.version?.() || '' },
    adb: snap.adb,
    diagnosis: snap.diagnosis,
    config: redactDiagnosticsConfig(config),
    update: snap.update,
    history: { events: history.length, days: config.historyDays, fileBytes: (() => { try { return fs.statSync(HISTORY_FILE).size; } catch { return 0; } })() },
    logs: logs.slice(-100),
  };
  return { ok: true, json: bundle, text: JSON.stringify(bundle, null, 2) };
}

// ───────────────────────────── HTTP ─────────────────────────────

const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };
const API_BODY_MAX_BYTES = 65536;
const MOBILE_BODY_MAX_BYTES = 16384;

function readBodyResult(req, maxBytes = API_BODY_MAX_BYTES) {
  return new Promise((resolve) => {
    let data = '';
    let size = 0;
    let done = false;
    const finish = (result) => {
      if (done) return;
      done = true;
      req.removeListener('data', onData);
      req.removeListener('end', onEnd);
      req.removeListener('error', onError);
      resolve(result);
    };
    const onData = (chunk) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += buf.length;
      if (size > maxBytes) {
        finish({ ok: false, status: 413, error: `Request body is too large (${maxBytes} bytes max).` });
        try { req.resume(); } catch {}
        return;
      }
      data += buf.toString('utf8');
    };
    const onEnd = () => finish({ ok: true, raw: data });
    const onError = () => finish({ ok: false, status: 400, error: 'The request body could not be read.' });
    req.on('data', onData);
    req.on('end', onEnd);
    req.on('error', onError);
  });
}

async function readBody(req, maxBytes = API_BODY_MAX_BYTES) {
  const result = await readBodyResult(req, maxBytes);
  if (!result.ok) return {};
  try { return JSON.parse(result.raw || '{}'); } catch { return {}; }
}

async function readJsonBody(req, maxBytes = API_BODY_MAX_BYTES) {
  const result = await readBodyResult(req, maxBytes);
  if (!result.ok) return result;
  try {
    const body = JSON.parse(result.raw || '{}');
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return { ok: false, status: 400, error: 'Body must be a JSON object.' };
    }
    return { ok: true, body };
  } catch {
    return { ok: false, status: 400, error: 'Body must be valid JSON.' };
  }
}

function hostnameFromHostHeader(host) {
  const s = String(host || '').trim().toLowerCase();
  if (!s) return '';
  if (s.startsWith('[')) {
    const end = s.indexOf(']');
    return end > 0 ? s.slice(1, end) : '';
  }
  return s.split(':')[0];
}

function isLoopbackHostname(name) {
  const h = String(name || '').toLowerCase();
  return h === 'localhost' || h === '::1' || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h);
}

function sameOriginUrl(raw, host) {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'http:') return false;
    if (!isLoopbackHostname(u.hostname)) return false;
    return u.host.toLowerCase() === String(host || '').toLowerCase();
  } catch {
    return false;
  }
}

// Guards the localhost API against DNS rebinding and cross-site browser requests.
function guardLocalApiRequest(req, pathname) {
  const host = req.headers.host || '';
  if (!isLoopbackHostname(hostnameFromHostHeader(host))) {
    return { status: 403, error: 'ADB Anchor only accepts requests for a loopback address.' };
  }
  const origin = req.headers.origin;
  if (origin !== undefined && sameOriginUrl(origin, host) !== true) {
    return { status: 403, error: 'Cross-origin requests to the local API are not allowed.' };
  }
  const referer = req.headers.referer;
  if (referer !== undefined && sameOriginUrl(referer, host) !== true) {
    return { status: 403, error: 'Cross-origin requests to the local API are not allowed.' };
  }
  if (req.method === 'POST' && pathname !== '/api/upload-apk' && pathname !== '/api/upload-file') {
    const ct = String(req.headers['content-type'] || '').toLowerCase();
    if (!/^application\/json(?:\s*;|$)/.test(ct.trim())) {
      return { status: 415, error: 'POST requests to the local API must use Content-Type: application/json.' };
    }
  }
  return null;
}

function isSameOriginBrowserRequest(req) {
  const host = req.headers.host || '';
  const origin = req.headers.origin;
  if (origin !== undefined) return sameOriginUrl(origin, host) === true;
  const referer = req.headers.referer;
  if (referer !== undefined) return sameOriginUrl(referer, host) === true;
  return false;
}

function requestHasValidApiToken(req) {
  const m = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization || '');
  if (!m) return false;
  return verifyTokenHash(m[1], config.apiTokenHash);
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
      for (const key of ['keepRunning', 'launchAtLogin', 'notify', 'keepPairing', 'autoWireless', 'requireToken', 'clipboardSync', 'allowRemoteUnlock']) {
        if (key in patch) {
          if (typeof patch[key] !== 'boolean') return { ok: false, error: `${key} must be true or false.` };
          next[key] = patch[key];
        }
      }
      if ('mutedApps' in patch) {
        if (!Array.isArray(patch.mutedApps)) return { ok: false, error: 'mutedApps must be a list.' };
        if (patch.mutedApps.length > 200) return { ok: false, error: 'Too many muted apps.' };
        next.mutedApps = patch.mutedApps;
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
      const wasClipboardSync = config.settings.clipboardSync;
      const normalized = normalizeSettings(next);
      if (normalized.launchAtLogin !== wasLaunchAtLogin) {
        const applied = await setLaunchAtLogin(normalized.launchAtLogin);
        if (!applied.ok) return { ok: false, error: applied.error || 'Could not update Launch at login.' };
      }
      const wasAutoWireless = config.settings.autoWireless;
      config.settings = normalized;
      if (normalized.autoWireless !== wasAutoWireless) {
        const usbRule = config.rules.find((r) => r.id === 'usb-wireless');
        if (usbRule) usbRule.enabled = normalized.autoWireless;
        log('info', normalized.autoWireless
          ? 'USB plugged → turn on wireless rule is on.'
          : 'USB plugged → turn on wireless rule is off.');
      }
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
      if (config.settings.clipboardSync !== wasClipboardSync) {
        log('info', config.settings.clipboardSync ? 'Clipboard sync is on.' : 'Clipboard sync is off.');
        broadcastClipboard(clipboardHistory[0] || null);
      }
      if (!config.settings.allowRemoteUnlock) clearPendingUnlock();
      return { ok: true, settings: { ...config.settings } };
    }
    case 'system-event': {
      return handleSystemEvent(body.event);
    }
    case 'ring-phone': {
      return ringPhoneAction(body);
    }
    case 'unlock-phone': {
      return unlockPhoneAction();
    }
    case 'rules-list': {
      return { ok: true, rules: config.rules };
    }
    case 'rule-toggle': {
      const id = typeof body.id === 'string' ? body.id.trim() : '';
      const rule = config.rules.find((r) => r.id === id);
      if (!rule) return { ok: false, error: 'That rule doesn’t exist.' };
      if ('enabled' in body && typeof body.enabled !== 'boolean') return { ok: false, error: 'enabled must be true or false.' };
      rule.enabled = typeof body.enabled === 'boolean' ? body.enabled : !rule.enabled;
      if (rule.id === 'usb-wireless') config.settings.autoWireless = rule.enabled;
      saveConfigNow();
      log('info', `Rule “${rule.name}” is ${rule.enabled ? 'on' : 'off'}.`);
      broadcastSoon();
      return { ok: true, rule, rules: config.rules, settings: { ...config.settings } };
    }
    case 'watch-pause': {
      return watchPause(body.minutes);
    }
    case 'watch-resume': {
      return watchResume();
    }
    case 'clipboard-set': {
      if (!config.settings.clipboardSync) return { ok: false, error: 'Clipboard sync is off. Turn it on in ADB Anchor first.' };
      const source = body.source === 'phone' ? 'phone' : 'mac';
      const kind = body.kind === 'image' ? 'image' : 'text';
      if (kind === 'image') {
        const rawFile = typeof body.file === 'string' ? body.file : '';
        const file = path.basename(rawFile);
        if (!rawFile || file !== rawFile || !/^[A-Za-z0-9._-]+$/.test(file)) {
          return { ok: false, error: 'Image clip needs a valid file name.' };
        }
        const filePath = path.join(CLIPS_DIR, file);
        let stat;
        try { stat = fs.statSync(filePath); } catch {
          return { ok: false, error: 'The clipboard image wasn’t saved.' };
        }
        if (!stat.isFile()) return { ok: false, error: 'The clipboard image wasn’t saved.' };
        if (stat.size > CLIP_MAX_BYTES) {
          try { fs.rmSync(filePath, { force: true }); } catch {}
          return { ok: false, error: 'That image is too large to sync (5 MB max).' };
        }
        if (!/\.png$/i.test(file)) return { ok: false, error: 'Clipboard images must be PNG.' };
        const w = Number.isFinite(Number(body.w)) ? Math.max(0, Math.round(Number(body.w))) : 0;
        const h = Number.isFinite(Number(body.h)) ? Math.max(0, Math.round(Number(body.h))) : 0;
        const entry = recordClipboardClip({ kind: 'image', source, file, w, h }, { broadcast: false });
        if (!entry) return { ok: false, error: 'Couldn’t save that clip.' };
        pruneClipboardFiles();
        broadcastClipboard(entry);
        return { ok: true, clip: entry, current: clipboardHistory[0], history: clipboardHistory };
      }
      if (typeof body.text !== 'string' || !body.text) return { ok: false, error: 'Nothing to copy.' };
      if (body.text.length > CLIPBOARD_TEXT_MAX) return { ok: false, error: 'That text is too large to sync (100,000 characters max).' };
      const current = clipboardHistory[0] || null;
      if (current && current.kind === 'text' && current.source === source && current.text === body.text) {
        return { ok: true, duplicate: true, clip: current, current, history: clipboardHistory };
      }
      const entry = recordClipboardClip({ kind: 'text', source, text: body.text });
      if (!entry) return { ok: false, error: 'Couldn’t save that clip.' };
      return { ok: true, clip: entry, current: clipboardHistory[0], history: clipboardHistory };
    }
    case 'clipboard-history': {
      return { ok: true, ...clipboardSnapshot() };
    }
    case 'clipboard-clear': {
      return clipboardClear();
    }
    case 'device-rename': {
      return renameDevice(body.entityId || body.id, body.nickname);
    }
    case 'reconnect-all': {
      const entities = buildEntities();
      if (!entities.length) return { ok: true, message: 'No devices to reconnect.', count: 0 };
      for (const e of entities) { try { await reconnectEntity(e.id); } catch {} }
      return { ok: true, message: `Reconnecting ${entities.length} device${entities.length === 1 ? '' : 's'}…`, count: entities.length };
    }
    case 'connect-saved': {
      const eps = Object.values(config.endpoints).filter((ep) => ep.enabled);
      if (!eps.length) return { ok: true, message: 'No saved Wi-Fi devices to connect.', count: 0 };
      for (const ep of eps) { if (!busy.has('ep:' + ep.id)) connectEndpoint(ep.id, { auto: true }).catch(() => {}); }
      return { ok: true, message: `Connecting ${eps.length} saved Wi-Fi device${eps.length === 1 ? '' : 's'}…`, count: eps.length };
    }
    case 'keep-pairing': {
      const ent = body.entityId ? findEntity(body.entityId) : null;
      const eps = ent?.endpoint ? [config.endpoints[ent.endpoint.id]].filter(Boolean) : Object.values(config.endpoints).filter((ep) => ep.enabled);
      let did = 0;
      for (const ep of eps) {
        const serial = connectionSerialFor(ep);
        if (!serial) continue;
        const r = await adb(['-s', serial, 'shell', 'settings', 'put', 'global', 'adb_allowed_connection_time', '0'], 5000);
        if (r.ok) {
          config.pairing[ep.id] = { at: now(), allowedMs: 0, expiresAt: null, neverExpires: true };
          did++;
        }
      }
      if (!did) return { ok: false, error: 'Connect the phone over Wi-Fi first, then try again.' };
      config.settings.keepPairing = true;
      saveConfigNow();
      log('ok', 'Keep pairing is on. Wireless debugging pairing won’t expire for these devices.');
      broadcastSoon();
      return { ok: true, message: 'Pairing kept — wireless debugging won’t expire.', settings: { ...config.settings } };
    }
    case 'notify-mute': {
      const minutes = Number(body.minutes);
      if (!Number.isFinite(minutes) || minutes < 0) return { ok: false, error: 'Mute minutes must be zero or more.' };
      const m = Math.min(1440, Math.round(minutes));
      config.settings.notificationsMutedUntil = m > 0 ? now() + m * 60000 : 0;
      saveConfigNow();
      log('info', m > 0 ? `Notifications muted for ${m} minute${m === 1 ? '' : 's'}.` : 'Notifications unmuted.');
      broadcastSoon();
      return { ok: true, notificationsMutedUntil: config.settings.notificationsMutedUntil, minutes: m };
    }
    case 'update-download': {
      if (updating) return { ok: false, error: 'An update is being installed.' };
      return downloadUpdate();
    }
    case 'update-install': {
      return installUpdate({ dryRun: !!body.dryRun });
    }
    case 'diagnostics': {
      const bundle = buildDiagnostics();
      return { ok: true, text: bundle.text, diagnostics: bundle.json, message: 'Diagnostics bundle ready.' };
    }
    case 'setup-dismiss': {
      config.setupDone = true;
      saveConfigNow();
      log('info', 'Setup checklist dismissed.');
      broadcastSoon();
      return { ok: true };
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
    case 'mobile-qr': {
      const payload = mobileLinkQrPayload();
      if (!payload.ok) return payload;
      const pairing = (adbFound && serverOk) ? createQrPairingSession() : null;
      return {
        ok: true,
        url: payload.url,
        svg: payload.svg,
        code: payload.code,
        host: payload.host,
        port: payload.port,
        name: payload.name,
        expiresAt: payload.expiresAt,
        pairing: pairing ? { url: pairing.url, svg: pairing.svg, expiresAt: pairing.expiresAt } : null,
      };
    }
    case 'mobile-new-code': {
      config.mobileCode = newMobileCode();
      saveConfig();
      log('info', 'New phone access code. Phones that are already linked stay linked.');
      return { ok: true, message: 'New code. Phones that are already linked stay linked.' };
    }
    case 'mobile-unlink-one': {
      const id = String(body.id || '').trim();
      if (!id) return { ok: false, error: 'Pick which linked phone to unlink.' };
      const tokens = config.mobileTokens && typeof config.mobileTokens === 'object' ? config.mobileTokens : {};
      let name = '';
      let removed = 0;
      for (const [key, rec] of Object.entries(tokens)) {
        if (rec && rec.id === id) {
          name = String(rec.name || '').trim() || 'A phone';
          delete tokens[key];
          closeMobileSseClients(key);
          removed += 1;
        }
      }
      if (!removed) return { ok: false, error: 'That phone is no longer linked.' };
      saveConfigNow();
      log('info', `${name} was unlinked from ADB Anchor.`);
      return { ok: true, message: `${name} unlinked.` };
    }
    case 'mobile-unlink-all': {
      const count = Object.keys(config.mobileTokens || {}).length;
      config.mobileTokens = {};
      saveConfig();
      closeMobileSseClients(null);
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
    case 'open-url': return openUrlAction(body.entityId, body.url);
    case 'launch-app': return launchAppAction(body.entityId, body.package || body.app);
    case 'stop-app': return stopAppAction(body.entityId, body.package || body.app);
    case 'list-packages': return listPackagesAction(body.entityId);
    case 'push-file': return pushFileAction(body.entityId, body.path || body.local);
    case 'pull-file': return pullFileAction(body.entityId, body.remote, body.destination || body.local);
    case 'input': return inputAction(body.entityId, body.mode, body.value);
    case 'recent-errors': return recentErrorsAction(body.entityId, body.package, body.lines);
    case 'list-photos': return listPhotosAction(body.entityId, body.limit);
    case 'get-photo': return getPhotoAction(body.entityId, body.path);
    case 'save-photo': return savePhotoAction(body.entityId, body.path);
    case 'notify-reply': return startPhoneReply(body);
    case 'volume-set': return setVolumeAction(body.entityId, body.level);
    case 'brightness-set': return setBrightnessAction(body.entityId, body.level);
    case 'agent-audit': return recordAgentAudit(body);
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
const mobileRate = new Map(); // `${ip}|${path}` -> [timestamps]
const MOBILE_RATE_MAX = 60;
const MOBILE_RATE_WINDOW_MS = 60000;

function mobileRateBlocked(ip, route) {
  const key = `${ip}|${route}`;
  const cutoff = now() - MOBILE_RATE_WINDOW_MS;
  const hits = (mobileRate.get(key) || []).filter((t) => t > cutoff);
  if (hits.length >= MOBILE_RATE_MAX) {
    mobileRate.set(key, hits);
    return Math.max(1, Math.ceil((hits[0] + MOBILE_RATE_WINDOW_MS - now()) / 1000));
  }
  hits.push(now());
  mobileRate.set(key, hits);
  if (mobileRate.size > 400) mobileRate.delete(mobileRate.keys().next().value);
  return 0;
}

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

function mobileLinks() {
  const tokens = config.mobileTokens && typeof config.mobileTokens === 'object' ? config.mobileTokens : {};
  const links = [];
  for (const rec of Object.values(tokens)) {
    if (!rec || typeof rec !== 'object' || !rec.id) continue;
    links.push({
      id: rec.id,
      name: String(rec.name || '').trim().slice(0, 60) || 'Android phone',
      createdAt: rec.createdAt || 0,
      lastSeen: rec.lastSeen || 0,
    });
  }
  links.sort((a, b) => (b.lastSeen || 0) - (a.lastSeen || 0) || (b.createdAt || 0) - (a.createdAt || 0));
  return links;
}

function mobileInfo() {
  const host = primaryLanAddress();
  const links = mobileLinks();
  return {
    port: MOBILE_PORT,
    host,
    address: host ? `${host}:${MOBILE_PORT}` : null,
    code: config.mobileCode,
    linked: links.length,
    links,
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
      name: e.nickname || e.name,
      nickname: e.nickname || null,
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
    clipboard: snap.clipboard,
    controls: snap.controls,
    rules: config.rules,
    stats: computeStats(),
    recentDrops: recentDrops(8),
    serverTime: now(),
  };
}

const MOBILE_QR_LINK_TTL_MS = 10 * 60 * 1000;
const MOBILE_QR_PAIR_TTL_MS = 5 * 60 * 1000;
const mobileQrCodes = new Map(); // short-lived 6-digit codes issued for QR sharing
const qrPairingSessions = new Map(); // service name -> pending QR pairing session
let qrPairingTimer = null;
let qrPairingBusy = false;

function randomQrToken(length) {
  const alphabet = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  const bytes = crypto.randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i++) out += alphabet[bytes[i] % alphabet.length];
  return out;
}

function cleanupMobileQrState() {
  const t = now();
  for (const [code, expiresAt] of mobileQrCodes) {
    if (expiresAt <= t) mobileQrCodes.delete(code);
  }
  for (const [service, session] of qrPairingSessions) {
    if (session.expiresAt <= t && session.status !== 'pairing') qrPairingSessions.delete(service);
  }
}

function issueMobileQrCode() {
  cleanupMobileQrState();
  let code = newMobileCode();
  let tries = 0;
  while ((mobileQrCodes.has(code) || code === config.mobileCode) && tries++ < 20) code = newMobileCode();
  mobileQrCodes.set(code, now() + MOBILE_QR_LINK_TTL_MS);
  while (mobileQrCodes.size > 24) mobileQrCodes.delete(mobileQrCodes.keys().next().value);
  return code;
}

function mobileLinkQrPayload() {
  const host = primaryLanAddress();
  if (!host) return { ok: false, error: 'Connect this Mac to Wi-Fi or Ethernet so your phone can reach it, then try again.' };
  const code = issueMobileQrCode();
  const name = macName();
  const url = `adbanchor://link?host=${encodeURIComponent(host)}&port=${MOBILE_PORT}&code=${code}&name=${encodeURIComponent(name)}`;
  let svg;
  try {
    svg = qrSvg(url, { margin: 4, size: 260, title: 'ADB Anchor phone link' });
  } catch (e) {
    return { ok: false, error: e?.message || 'Could not make the QR code.' };
  }
  return {
    ok: true,
    url,
    svg,
    code,
    host,
    port: MOBILE_PORT,
    name,
    expiresAt: now() + MOBILE_QR_LINK_TTL_MS,
  };
}

function ensureQrPairingWatcher() {
  if (qrPairingTimer) return;
  qrPairingTimer = setInterval(() => { pollQrPairingSessions().catch(() => {}); }, 3000);
  if (qrPairingTimer.unref) qrPairingTimer.unref();
}

function createQrPairingSession() {
  cleanupMobileQrState();
  const service = `studio-${randomQrToken(10)}`;
  const password = randomQrToken(10);
  const session = {
    service,
    password,
    createdAt: now(),
    expiresAt: now() + MOBILE_QR_PAIR_TTL_MS,
    status: 'waiting',
  };
  qrPairingSessions.set(service, session);
  while (qrPairingSessions.size > 8) qrPairingSessions.delete(qrPairingSessions.keys().next().value);
  ensureQrPairingWatcher();
  const url = `WIFI:T:ADB;S:${service};P:${password};;`;
  return {
    service,
    url,
    svg: qrSvg(url, { margin: 4, size: 220, title: 'Pair your phone wirelessly' }),
    expiresAt: session.expiresAt,
  };
}

async function pollQrPairingSessions() {
  if (qrPairingBusy) return;
  cleanupMobileQrState();
  const active = [...qrPairingSessions.values()].filter((s) => s.status === 'waiting');
  if (!active.length) {
    if (qrPairingTimer) {
      clearInterval(qrPairingTimer);
      qrPairingTimer = null;
    }
    return;
  }
  if (!adbFound || !serverOk) return;
  qrPairingBusy = true;
  try {
    await refreshMdnsFactsNow();
    const services = diagnosisFacts.mdns.services || [];
    for (const session of active) {
      if (session.status !== 'waiting') continue;
      const match = services.find((s) => s.type === 'pairing' && String(s.instance || '').includes(session.service));
      if (!match) continue;
      session.status = 'pairing';
      completeQrPairing(session, match).catch(() => { session.status = 'waiting'; });
    }
  } finally {
    qrPairingBusy = false;
  }
}

async function completeQrPairing(session, match) {
  const address = `${match.host}:${match.port}`;
  setBusy('qr-pair', 'Pairing phone');
  broadcastSoon();
  try {
    const r = await adb(['pair', address, session.password], 15000);
    const out = `${r.out}\n${r.err}`.trim();
    if (!/Successfully paired/i.test(out)) {
      session.status = 'waiting';
      session.error = /wrong password|bad password/i.test(out)
        ? 'That pairing QR expired. Open Share again for a fresh one.'
        : 'Could not pair the phone. On the phone, scan the QR code again.';
      log('warn', `QR pairing failed for ${address}. ${r.err || r.out || ''}`.trim());
      return;
    }
    session.status = 'paired';
    log('ok', `Paired with ${match.host} over Wi-Fi by QR.`);
    await refreshMdnsFactsNow();
    const connect = (diagnosisFacts.mdns.services || [])
      .find((s) => s.type === 'connect' && s.host === match.host);
    if (connect) {
      const ep = ensureEndpointForPaired(connect.host, connect.port, null);
      ep.enabled = true;
      ep.mode = null;
      saveConfig();
      await connectEndpoint(ep.id, { auto: false });
    }
    qrPairingSessions.delete(session.service);
    saveConfigNow();
  } finally {
    clearBusy('qr-pair');
    broadcastSoon();
  }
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
  let raw = m ? m[1] : '';
  if (!raw) {
    try { raw = new URL(req.url, 'http://lan').searchParams.get('token') || ''; } catch {}
  }
  if (!raw) return null;
  const hashed = hashOpaqueToken(raw);
  const rec = config.mobileTokens && config.mobileTokens[hashed];
  return rec ? { token: hashed, rec } : null;
}

async function handleMobile(req, res) {
  const p = new URL(req.url, 'http://lan').pathname;
  const ip = String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');

  if (p === '/m/ping' && req.method === 'GET') {
    return sendJson(res, 200, { ok: true, app: 'adb-anchor' });
  }

  if (p === '/m/link' && req.method === 'POST') {
    const rateWait = mobileRateBlocked(ip, 'link');
    if (rateWait > 0) return sendJson(res, 429, { ok: false, error: `Too many requests. Wait ${rateWait} seconds and try again.`, retry: rateWait });
    const lock = linkLockSeconds(ip);
    if (lock > 0) return sendJson(res, 429, { ok: false, error: `Too many tries. Wait ${lock} seconds and try again.`, retry: lock });
    const parsed = await readJsonBody(req, MOBILE_BODY_MAX_BYTES);
    if (!parsed.ok) return sendJson(res, parsed.status, { ok: false, error: parsed.error });
    const body = parsed.body;
    const code = String(body.code || '').trim();
    cleanupMobileQrState();
    const qrCodeExpires = mobileQrCodes.get(code);
    const usedQrCode = qrCodeExpires !== undefined && qrCodeExpires > now();
    if (code !== config.mobileCode && !usedQrCode) {
      noteLinkFailure(ip);
      return sendJson(res, 403, { ok: false, error: 'That code doesn’t match the one shown in ADB Anchor on your Mac. Check the Mac and try again.' });
    }
    if (usedQrCode) mobileQrCodes.delete(code);
    linkFailures.delete(ip);
    const token = crypto.randomBytes(24).toString('base64url');
    const requestedName = body.deviceName !== undefined ? body.deviceName : body.name;
    const name = (String(requestedName || '').trim().slice(0, 60) || 'Android phone');
    if (!config.mobileTokens || typeof config.mobileTokens !== 'object') config.mobileTokens = {};
    const entries = Object.entries(config.mobileTokens);
    if (entries.length >= 12) {
      entries.sort((a, b) => (a[1].createdAt || 0) - (b[1].createdAt || 0));
      for (const [k] of entries.slice(0, entries.length - 11)) {
        delete config.mobileTokens[k];
        closeMobileSseClients(k);
      }
    }
    const linkId = crypto.randomBytes(8).toString('hex');
    config.mobileTokens[hashOpaqueToken(token)] = { id: linkId, name, createdAt: now(), lastSeen: now() };
    saveConfigNow();
    log('ok', `${name} linked to ADB Anchor from the phone app.`);
    return sendJson(res, 200, { ok: true, token, linkId, mac: { name: macName(), host: primaryLanAddress(), port: MOBILE_PORT } });
  }

  // Everything below needs the token the phone got when it linked.
  if (p === '/m/action' && req.method === 'POST') {
    const rateWait = mobileRateBlocked(ip, 'action');
    if (rateWait > 0) return sendJson(res, 429, { ok: false, error: `Too many requests. Wait ${rateWait} seconds and try again.`, retry: rateWait });
  }
  const auth = mobileTokenRecord(req);
  if (!auth) {
    return sendJson(res, 401, { ok: false, error: 'This phone isn’t linked to that Mac anymore. Link it again with the code shown in ADB Anchor.' });
  }
  if (now() - (auth.rec.lastSeen || 0) > 60000) { auth.rec.lastSeen = now(); saveConfig(); }

  if (p.startsWith('/m/clip/') && req.method === 'GET') {
    let id = '';
    try { id = decodeURIComponent(p.slice('/m/clip/'.length)); } catch { return sendJson(res, 400, { ok: false, error: 'Bad clip id.' }); }
    const clip = findImageClip(id);
    if (!clip) return sendJson(res, 404, { ok: false, error: 'That clipboard image is no longer available.' });
    try {
      const data = fs.readFileSync(path.join(CLIPS_DIR, clip.file));
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store', 'Content-Length': data.length });
      res.end(data);
    } catch {
      sendJson(res, 404, { ok: false, error: 'That clipboard image is no longer available.' });
    }
    return;
  }

  if (p === '/m/state' && req.method === 'GET') {
    return sendJson(res, 200, mobileState());
  }

  if (p === '/m/events' && req.method === 'GET') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    try { req.socket.setTimeout(0); } catch {}
    res.write(': connected\n\n');
    const client = { res, token: auth.token, keepAlive: null };
    client.keepAlive = setInterval(() => {
      try { res.write(': keep-alive\n\n'); } catch { dropMobileSseClient(client); }
    }, 20000);
    if (client.keepAlive.unref) client.keepAlive.unref();
    mobileSseClients.add(client);
    res.on('close', () => dropMobileSseClient(client));
    sendMobileEvent(client, 'hello', {
      ok: true,
      serverTime: now(),
      version: APP_VERSION,
      mac: { name: macName(), host: primaryLanAddress(), port: MOBILE_PORT },
    });
    return;
  }

  if (p === '/m/action' && req.method === 'POST') {
    const parsed = await readJsonBody(req, MOBILE_BODY_MAX_BYTES);
    if (!parsed.ok) return sendJson(res, parsed.status, { ok: false, error: parsed.error });
    const body = parsed.body;
    const type = String(body.type || '');
    if (type === 'notify-post') return sendJson(res, 200, postPhoneNotification(body));
    if (type === 'notify-remove') return sendJson(res, 200, removePhoneNotification(body.key));
    if (type === 'notify-reply-result') return sendJson(res, 200, settlePhoneReply(body));
    if (type === 'unlock-result') return sendJson(res, 200, settleUnlockResult(body));
    if (type === 'unlink') {
      delete config.mobileTokens[auth.token];
      saveConfigNow();
      closeMobileSseClients(auth.token);
      log('info', `${auth.rec.name || 'A phone'} unlinked from ADB Anchor.`);
      return sendJson(res, 200, { ok: true });
    }
    if (!['reconnect', 'restart-adb', 'wireless', 'wireless-on', 'wireless-off', 'select', 'clipboard-set', 'screenshot', 'volume-set', 'brightness-set', 'rule-toggle'].includes(type)) {
      return sendJson(res, 400, { ok: false, error: 'That action isn’t available from the phone app.' });
    }
    const args = { type, entityId: body.entityId, on: !!body.on, id: body.entityId };
    if (type === 'clipboard-set' || type === 'volume-set' || type === 'brightness-set') {
      args.level = body.level;
    }
    if (type === 'rule-toggle') {
      args.id = typeof body.id === 'string' ? body.id : (typeof body.ruleId === 'string' ? body.ruleId : '');
      args.enabled = body.enabled;
      delete args.entityId;
      delete args.on;
    }
    if (type === 'clipboard-set') {
      args.source = 'phone';
      args.kind = body.kind === 'image' ? 'image' : 'text';
      args.text = body.text;
    }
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
    handleMobile(req, res).catch(() => {
      if (res.headersSent) { try { res.end(); } catch {} return; }
      sendJson(res, 500, { ok: false, error: 'Something went wrong on the Mac. Try again.' });
    });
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

function actionDevice(entityId) {
  const e = findEntity(entityId || config.selectedId);
  if (!e) return { error: 'That device is no longer here.' };
  const serial = entitySerial(e);
  if (!e.online || !serial) return { error: 'Connect the phone to this Mac first (USB or Wi-Fi), then try again.' };
  return { e, serial };
}

async function runAgentDeviceCommand(entityId, args, { timeout = 10000, busyLabel = 'Working', shell = true } = {}) {
  const target = actionDevice(entityId);
  if (target.error) return { ok: false, error: target.error };
  const { e, serial } = target;
  const busyKeys = ['usb:' + serial, 'net:' + serial];
  for (const k of busyKeys) setBusy(k, busyLabel);
  broadcastSoon();
  try {
    const fullArgs = ['-s', serial, ...(shell ? ['shell'] : []), ...args];
    const r = await adb(fullArgs, timeout);
    return { ...r, e, serial };
  } finally {
    for (const k of busyKeys) clearBusy(k);
    broadcastSoon();
  }
}

async function openUrlAction(entityId, rawUrl) {
  const url = normalizeDeepLink(rawUrl);
  if (!url) return { ok: false, error: 'open-url needs a valid http, https or app link.' };
  const r = await runAgentDeviceCommand(entityId, ['am', 'start', '-a', 'android.intent.action.VIEW', '-d', url], { busyLabel: 'Opening link' });
  if (r.ok === false && r.error) return { ok: false, error: r.error };
  if (!r.ok) return { ok: false, error: 'The phone didn’t open that link. Unlock it and try again.' };
  log('ok', `Opened a link on ${r.e.name}.`);
  return { ok: true, url, message: `Opened the link on ${r.e.name}.` };
}

async function launchAppAction(entityId, rawPackage) {
  const pkg = normalizePackageName(rawPackage);
  if (!pkg) return { ok: false, error: 'That doesn’t look like an Android package name (for example com.example.app).' };
  const r = await runAgentDeviceCommand(entityId, ['monkey', '-p', pkg, '-c', 'android.intent.category.LAUNCHER', '1'], { busyLabel: 'Launching app' });
  if (r.ok === false && r.error) return { ok: false, error: r.error };
  if (!r.ok) return { ok: false, error: `Couldn’t launch ${pkg} on the phone.` };
  log('ok', `Launched ${pkg} on ${r.e.name}.`);
  return { ok: true, package: pkg, message: `Launched ${pkg} on ${r.e.name}.` };
}

async function stopAppAction(entityId, rawPackage) {
  const pkg = normalizePackageName(rawPackage);
  if (!pkg) return { ok: false, error: 'That doesn’t look like an Android package name (for example com.example.app).' };
  const r = await runAgentDeviceCommand(entityId, ['am', 'force-stop', pkg], { busyLabel: 'Stopping app' });
  if (r.ok === false && r.error) return { ok: false, error: r.error };
  if (!r.ok) return { ok: false, error: `Couldn’t stop ${pkg} on the phone.` };
  log('ok', `Stopped ${pkg} on ${r.e.name}.`);
  return { ok: true, package: pkg, message: `Stopped ${pkg} on ${r.e.name}.` };
}

async function listPackagesAction(entityId) {
  const r = await runAgentDeviceCommand(entityId, ['pm', 'list', 'packages', '-3'], { busyLabel: 'Listing apps' });
  if (r.ok === false && r.error) return { ok: false, error: r.error };
  if (!r.ok) return { ok: false, error: 'Couldn’t list apps on the phone. Unlock it and try again.' };
  const packages = String(r.out || '')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith('package:'))
    .map((line) => line.slice('package:'.length).trim())
    .filter((pkg) => normalizePackageName(pkg))
    .sort();
  return { ok: true, packages, message: `Found ${packages.length} third-party app${packages.length === 1 ? '' : 's'} on ${r.e.name}.` };
}

async function pushFileAction(entityId, rawPath) {
  const raw = typeof rawPath === 'string' ? rawPath.trim() : '';
  if (!raw) return { ok: false, error: 'Choose a file to push.' };
  const file = path.resolve(raw);
  let stat;
  try { stat = fs.statSync(file); } catch { return { ok: false, error: `File not found: ${file}` }; }
  if (!stat.isFile()) return { ok: false, error: 'Choose a file, not a folder.' };
  const name = path.basename(file);
  if (!name) return { ok: false, error: 'Choose a file to push.' };
  const remote = `/sdcard/Download/${name}`;
  const r = await runAgentDeviceCommand(entityId, ['push', file, remote], { timeout: 90000, busyLabel: 'Pushing file', shell: false });
  if (r.error) return { ok: false, error: r.error };
  if (!r.ok) return { ok: false, error: `Couldn’t push ${name} to the phone.` };
  log('ok', `Pushed ${name} to ${r.e.name}.`);
  return { ok: true, local: file, remote, message: `Pushed ${name} to ${r.e.name}.` };
}

async function pullFileAction(entityId, rawRemote, rawDestination) {
  const remote = normalizeRemotePath(rawRemote);
  if (!remote) return { ok: false, error: 'Remote path must be an absolute path with no .. segments.' };
  const rawDest = typeof rawDestination === 'string' ? rawDestination.trim() : '';
  if (!rawDest) return { ok: false, error: 'Choose a local destination for the pulled file.' };
  let destination = path.resolve(rawDest);
  try {
    if (fs.statSync(destination).isDirectory()) destination = path.join(destination, path.basename(remote));
  } catch {}
  try { fs.mkdirSync(path.dirname(destination), { recursive: true }); } catch {}
  const r = await runAgentDeviceCommand(entityId, ['pull', remote, destination], { timeout: 90000, busyLabel: 'Pulling file', shell: false });
  if (r.error) return { ok: false, error: r.error };
  if (!r.ok) return { ok: false, error: `Couldn’t pull ${remote} from the phone.` };
  log('ok', `Pulled ${path.basename(remote)} from ${r.e.name}.`);
  return { ok: true, remote, local: destination, message: `Pulled ${path.basename(remote)} to ${destination}.` };
}

async function inputAction(entityId, rawMode, rawValue) {
  const mode = String(rawMode || '').trim().toLowerCase();
  if (mode === 'text') {
    const value = normalizeInputText(rawValue);
    if (!value) return { ok: false, error: 'Text must be 1–500 characters without control characters or shell symbols.' };
    const adbValue = value.replace(/ /g, '%s');
    const r = await runAgentDeviceCommand(entityId, ['input', 'text', adbValue], { timeout: 30000, busyLabel: 'Typing text' });
    if (r.error) return { ok: false, error: r.error };
    if (!r.ok) return { ok: false, error: 'Couldn’t type on the phone. Unlock it and try again.' };
    log('ok', `Typed text on ${r.e.name}.`);
    return { ok: true, mode: 'text', message: `Typed text on ${r.e.name}.` };
  }
  if (mode === 'keyevent') {
    const key = normalizeKeyEvent(rawValue);
    if (!key) return { ok: false, error: `keyevent must be one of: ${INPUT_KEYEVENTS.join(', ')}.` };
    const r = await runAgentDeviceCommand(entityId, ['input', 'keyevent', key], { timeout: 30000, busyLabel: 'Pressing key' });
    if (r.error) return { ok: false, error: r.error };
    if (!r.ok) return { ok: false, error: `Couldn’t press ${key} on the phone. Unlock it and try again.` };
    log('ok', `Pressed ${key} on ${r.e.name}.`);
    return { ok: true, mode: 'keyevent', value: key, message: `Pressed ${key} on ${r.e.name}.` };
  }
  return { ok: false, error: 'input mode must be text or keyevent.' };
}

const RECENT_ERRORS_MAX_LINES = 50;
const RECENT_ERRORS_MAX_BYTES = 8192;

async function recentErrorsAction(entityId, rawPackage, rawLines) {
  let pkg = null;
  if (rawPackage !== undefined && rawPackage !== null && String(rawPackage).trim()) {
    pkg = normalizePackageName(rawPackage);
    if (!pkg) return { ok: false, error: 'package must be an Android package name, for example com.example.app.' };
  }
  let limit = RECENT_ERRORS_MAX_LINES;
  if (rawLines !== undefined && rawLines !== null && rawLines !== '') {
    const n = Number(rawLines);
    if (!Number.isInteger(n) || n < 1 || n > RECENT_ERRORS_MAX_LINES) {
      return { ok: false, error: `lines must be a whole number from 1 to ${RECENT_ERRORS_MAX_LINES}.` };
    }
    limit = n;
  }
  const r = await runAgentDeviceCommand(entityId, ['logcat', '-d', '-t', '400', '*:E'], { timeout: 20000, busyLabel: 'Reading errors' });
  if (r.error) return { ok: false, error: r.error };
  if (!r.ok) return { ok: false, error: 'Couldn’t read recent errors from the phone. Unlock it and try again.' };
  let lines = String(r.out || '').split('\n').map((line) => line.replace(/\r$/, '')).filter((line) => line.trim());
  if (pkg) {
    let pid = '';
    const pidRes = await runAgentDeviceCommand(entityId, ['pidof', pkg], { timeout: 8000, busyLabel: 'Reading errors' });
    if (pidRes.ok) pid = String(pidRes.out || '').trim().split(/\s+/)[0] || '';
    const pidRe = pid ? new RegExp(`(?:^|\\s)${pid.replace(/[^0-9]/g, '')}(?:\\s|$)`) : null;
    lines = lines.filter((line) => line.includes(pkg) || (pidRe && pidRe.test(line)));
  }
  let truncated = lines.length > limit;
  const capped = lines.slice(-limit);
  const kept = [];
  let bytes = 0;
  for (let i = capped.length - 1; i >= 0; i--) {
    const line = capped[i];
    const size = Buffer.byteLength(line, 'utf8') + (kept.length ? 1 : 0);
    if (bytes + size > RECENT_ERRORS_MAX_BYTES) {
      truncated = true;
      break;
    }
    kept.unshift(line);
    bytes += size;
  }
  const message = kept.length
    ? `Found ${kept.length} recent error line${kept.length === 1 ? '' : 's'} on ${r.e.name}.`
    : 'No recent errors.';
  return { ok: true, package: pkg, lines: kept, count: kept.length, truncated, bytes, message };
}

function clampPercentLevel(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n)) return null;
  return Math.max(0, Math.min(100, Math.round(n)));
}

async function setVolumeAction(entityId, rawLevel) {
  const level = clampPercentLevel(rawLevel);
  if (level === null) return { ok: false, error: 'Volume must be a number between 0 and 100.' };
  const target = actionDevice(entityId);
  if (target.error) return { ok: false, error: target.error };
  let max = 15;
  const range = await adb(['-s', target.serial, 'shell', 'media', 'volume', '--stream', '3', '--get'], 10000);
  const m = /\[[0-9]+\.\.(\d+)\]/.exec(range.out || '') || /\[[0-9]+,\s*(\d+)\]/.exec(range.out || '');
  if (m) {
    const parsed = Number(m[1]);
    if (Number.isFinite(parsed) && parsed > 0 && parsed <= 100) max = parsed;
  }
  const steps = Math.round((level / 100) * max);
  let r = await adb(['-s', target.serial, 'shell', 'media', 'volume', '--stream', '3', '--set', String(steps)], 10000);
  if (!r.ok) {
    r = await adb(['-s', target.serial, 'shell', 'cmd', 'media_session', 'volume', '--stream', '3', '--set', String(steps)], 10000);
  }
  if (!r.ok) return { ok: false, error: 'Couldn’t change the phone’s volume.' };
  setPhoneControl(target.e.id, { volume: level });
  log('info', `Set ${target.e.name} volume to ${level}%.`);
  return { ok: true, level, steps, controls: controlsFor(target.e.id), message: `Volume set to ${level}%.` };
}

async function setBrightnessAction(entityId, rawLevel) {
  const level = clampPercentLevel(rawLevel);
  if (level === null) return { ok: false, error: 'Brightness must be a number between 0 and 100.' };
  const target = actionDevice(entityId);
  if (target.error) return { ok: false, error: target.error };
  const brightness = Math.round((level / 100) * 255);
  const r = await adb(['-s', target.serial, 'shell', 'settings', 'put', 'system', 'screen_brightness', String(brightness)], 10000);
  if (!r.ok) return { ok: false, error: 'Couldn’t change the phone’s brightness.' };
  setPhoneControl(target.e.id, { brightness: level });
  log('info', `Set ${target.e.name} brightness to ${level}%.`);
  return { ok: true, level, brightness, controls: controlsFor(target.e.id), message: `Brightness set to ${level}%.` };
}

// ───────────────────────────── phone photos ─────────────────────────────
// Phone → Mac photo browsing: list Camera/Pictures/Screenshots, stream one via /api/photo, save into ~/Pictures/ADB Anchor.

const PHOTO_LIST_PER_ROOT_MAX = 200;

function photoContentType(file) {
  const lower = String(file).toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.heic') || lower.endsWith('.heif')) return 'image/heic';
  return 'image/jpeg';
}

async function listPhotosAction(entityId, rawLimit) {
  const target = actionDevice(entityId);
  if (target.error) return { ok: false, error: target.error };
  const { e, serial } = target;
  const n = Number(rawLimit);
  const limit = Number.isFinite(n) && n > 0 ? Math.min(200, Math.max(1, Math.round(n))) : 60;
  const candidates = [];
  const seen = new Set();
  for (const root of PHOTO_ROOTS) {
    const r = await adb(['-s', serial, 'shell', 'ls', '-1t', root], 12000);
    if (!r.ok || !r.out) continue;
    let perRoot = 0;
    for (const rawLine of String(r.out).split('\n')) {
      const name = rawLine.trim();
      if (!name || name.includes('/')) continue;
      const full = normalizePhotoPath(`${root}/${name}`);
      if (!full || seen.has(full)) continue;
      seen.add(full);
      candidates.push(full);
      perRoot += 1;
      if (perRoot >= Math.min(limit, PHOTO_LIST_PER_ROOT_MAX)) break;
    }
  }
  if (!candidates.length) return { ok: true, entityId: e.id, photos: [], count: 0, message: 'No photos found in Camera or Screenshots.' };
  const stats = new Map();
  const CHUNK = 40;
  for (let i = 0; i < candidates.length; i += CHUNK) {
    const chunk = candidates.slice(i, i + CHUNK);
    const r = await adb(['-s', serial, 'shell', 'stat', '-c', "'%Y %s %n'", ...chunk], 15000);
    for (const line of String(r.out || '').split('\n')) {
      const m = /^(\d+)\s+(\d+)\s+(.+)$/.exec(line.trim());
      if (!m) continue;
      const full = normalizePhotoPath(m[3]);
      if (!full) continue;
      stats.set(full, { mtime: Number(m[1]) * 1000, size: Number(m[2]) });
    }
  }
  const photos = candidates
    .map((full) => {
      const st = stats.get(full) || { mtime: 0, size: 0 };
      return { path: full, name: full.slice(full.lastIndexOf('/') + 1), size: st.size, mtime: st.mtime };
    })
    .sort((a, b) => (b.mtime - a.mtime) || a.name.localeCompare(b.name))
    .slice(0, limit);
  return {
    ok: true,
    entityId: e.id,
    photos,
    count: photos.length,
    message: `Found ${photos.length} photo${photos.length === 1 ? '' : 's'} on ${e.name}.`,
  };
}

async function getPhotoAction(entityId, rawPath) {
  const target = actionDevice(entityId);
  if (target.error) return { ok: false, error: target.error };
  const photoPath = normalizePhotoPath(rawPath);
  if (!photoPath) return { ok: false, error: 'That photo path isn’t allowed. Pick a photo from Camera, Pictures or Screenshots.' };
  const r = await adb(['-s', target.serial, 'shell', 'stat', '-c', "'%Y %s'", photoPath], 10000);
  const m = /^\s*(\d+)\s+(\d+)/.exec(String(r.out || ''));
  if (!r.ok || !m) return { ok: false, error: 'That photo is no longer on the phone.' };
  const name = photoPath.slice(photoPath.lastIndexOf('/') + 1);
  return {
    ok: true,
    path: photoPath,
    name,
    size: Number(m[2]),
    mtime: Number(m[1]) * 1000,
    url: `/api/photo?entityId=${encodeURIComponent(target.e.id)}&path=${encodeURIComponent(photoPath)}`,
    message: `Ready to show ${name}.`,
  };
}

async function savePhotoAction(entityId, rawPath) {
  const target = actionDevice(entityId);
  if (target.error) return { ok: false, error: target.error };
  const photoPath = normalizePhotoPath(rawPath);
  if (!photoPath) return { ok: false, error: 'That photo path isn’t allowed. Pick a photo from Camera, Pictures or Screenshots.' };
  const dir = path.join(os.homedir(), 'Pictures', 'ADB Anchor');
  try { fs.mkdirSync(dir, { recursive: true }); } catch {
    return { ok: false, error: 'Couldn’t create the Pictures/ADB Anchor folder.' };
  }
  const name = photoPath.slice(photoPath.lastIndexOf('/') + 1);
  const ext = path.extname(name);
  const stem = name.slice(0, name.length - ext.length);
  let dest = path.join(dir, name);
  for (let i = 2; fs.existsSync(dest); i++) dest = path.join(dir, `${stem}-${i}${ext}`);
  const busyKeys = ['usb:' + target.serial, 'net:' + target.serial];
  for (const k of busyKeys) setBusy(k, 'Saving photo');
  broadcastSoon();
  try {
    const r = await adb(['-s', target.serial, 'pull', photoPath, dest], 60000);
    if (!r.ok) return { ok: false, error: `Couldn’t save ${name} from the phone.` };
    rememberArtifact(dest);
    log('ok', `Saved ${name} from ${target.e.name} to ${dest}.`);
    return { ok: true, path: dest, name, message: `Saved ${name} to Pictures/ADB Anchor.` };
  } finally {
    for (const k of busyKeys) clearBusy(k);
    broadcastSoon();
  }
}

function streamPhotoTo(res, req, entityId, rawPath) {
  const target = actionDevice(entityId);
  if (target.error) return sendJson(res, 404, { ok: false, error: target.error });
  const photoPath = normalizePhotoPath(rawPath);
  if (!photoPath) return sendJson(res, 400, { ok: false, error: 'That photo path isn’t allowed.' });
  if (!ADB) return sendJson(res, 503, { ok: false, error: 'adb was not found on this Mac.' });
  let child;
  try {
    child = spawn(ADB, ['-s', target.serial, 'exec-out', 'cat', photoPath], { stdio: ['ignore', 'pipe', 'pipe'] });
  } catch {
    return sendJson(res, 502, { ok: false, error: 'Couldn’t read that photo from the phone.' });
  }
  let started = false;
  let errText = '';
  const fail = (status, error) => {
    if (started || res.headersSent) { try { res.end(); } catch {} return; }
    sendJson(res, status, { ok: false, error });
  };
  child.stderr.on('data', (d) => { if (errText.length < 400) errText += d.toString(); });
  child.on('error', () => fail(502, 'Couldn’t read that photo from the phone.'));
  child.stdout.on('data', (chunk) => {
    if (!started) {
      started = true;
      res.writeHead(200, {
        'Content-Type': photoContentType(photoPath),
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      });
    }
    res.write(chunk);
  });
  child.stdout.on('end', () => { if (started) { try { res.end(); } catch {} } });
  child.on('close', (code) => {
    if (code !== 0) fail(code === 1 && /No such file/i.test(errText) ? 404 : 502, 'Couldn’t read that photo from the phone.');
  });
  req.on('close', () => { try { child.kill('SIGKILL'); } catch {} });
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

  if (p.startsWith('/api/')) {
    const blocked = guardLocalApiRequest(req, p);
    if (blocked) return sendJson(res, blocked.status, { ok: false, error: blocked.error });
  }

  if (p === '/api/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, app: 'adb-anchor', pid: process.pid }));
    return;
  }
  if (p === '/api/helper-presence') {
    if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'Use POST /api/helper-presence.' });
    const parsed = await readJsonBody(req);
    if (!parsed.ok) return sendJson(res, parsed.status, { ok: false, error: parsed.error });
    lastHelperPresenceAt = now();
    broadcastSoon();
    return sendJson(res, 200, { ok: true, present: true });
  }
  if (p === '/api/history.csv') {
    if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, 405, { ok: false, error: 'Use GET /api/history.csv.' });
    everHadClient = true;
    lastClientAt = now();
    const rawDays = url.searchParams.get('days');
    let days = rawDays === null || rawDays.trim() === '' ? config.historyDays : Number(rawDays);
    if (!Number.isFinite(days) || days <= 0) return sendJson(res, 400, { ok: false, error: 'days must be a positive number.' });
    days = Math.min(3650, Math.max(1, Math.round(days)));
    const cutoff = now() - days * 24 * 60 * 60 * 1000;
    const rows = history.filter((r) => r && Number(r.ts) >= cutoff);
    const csv = historyToCsv(rows);
    res.writeHead(200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="adb-anchor-history-${days}d.csv"`,
      'Cache-Control': 'no-store',
    });
    res.end(req.method === 'HEAD' ? '' : csv);
    return;
  }
  if (p === '/api/activity') {
    if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, 405, { ok: false, error: 'Use GET /api/activity.' });
    everHadClient = true;
    lastClientAt = now();
    const agentOnly = ['1', 'true', 'yes'].includes(String(url.searchParams.get('agent') || '').toLowerCase());
    const rawLimit = url.searchParams.get('limit');
    let limit = rawLimit === null || rawLimit.trim() === '' ? 100 : Number(rawLimit);
    if (!Number.isFinite(limit) || limit <= 0) return sendJson(res, 400, { ok: false, error: 'limit must be a positive number.' });
    limit = Math.min(500, Math.max(1, Math.round(limit)));
    const rows = history
      .filter((r) => r && (!agentOnly || r.kind === 'agent'))
      .slice(-limit)
      .map((r) => (r.kind === 'agent'
        ? {
          ts: r.ts, entity: r.entity, kind: r.kind, client: r.client || 'unknown', tool: r.tool || 'unknown',
          args: r.args && typeof r.args === 'object' ? r.args : {}, ok: r.ok === true, error: r.error || '', ms: r.ms || 0,
        }
        : { ts: r.ts, entity: r.entity, kind: r.kind }));
    return sendJson(res, 200, { ok: true, agent: agentOnly, activity: rows });
  }
  if (p === '/api/version') {
    if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, 405, { ok: false, error: 'Use GET /api/version.' });
    return sendJson(res, 200, { ok: true, app: 'adb-anchor', version: APP_VERSION, schemaVersion: SNAPSHOT_SCHEMA_VERSION });
  }
  if (p === '/api/qr.svg') {
    if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, 405, { ok: false, error: 'Use GET /api/qr.svg.' });
    const kind = (url.searchParams.get('for') || 'link').toLowerCase();
    let svg = '';
    let linkUrl = '';
    if (kind === 'link') {
      const payload = mobileLinkQrPayload();
      if (!payload.ok) return sendJson(res, 400, { ok: false, error: payload.error });
      svg = payload.svg;
      linkUrl = payload.url;
    } else if (kind === 'url') {
      const raw = (url.searchParams.get('url') || '').trim();
      if (!raw) return sendJson(res, 400, { ok: false, error: 'Pass a url to encode.' });
      if (raw.length > 1500) return sendJson(res, 400, { ok: false, error: 'That URL is too long for a QR code.' });
      try {
        svg = qrSvg(raw, { margin: 4, size: 260, title: 'QR code' });
      } catch (e) {
        return sendJson(res, 400, { ok: false, error: e?.message || 'Could not make the QR code.' });
      }
    } else {
      return sendJson(res, 400, { ok: false, error: 'Use for=link or for=url.' });
    }
    const headers = {
      'Content-Type': 'image/svg+xml; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    };
    if (linkUrl) headers['X-ADB-Anchor-Link'] = linkUrl;
    res.writeHead(200, headers);
    res.end(req.method === 'HEAD' ? '' : svg);
    return;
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
  if (p === '/api/upload-file') {
    if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'Use POST /api/upload-file with a file body.' });
    const name = sanitizeUploadName(url.searchParams.get('name') || 'file');
    const entityId = (url.searchParams.get('entityId') || '').trim() || config.selectedId;
    const e = findEntity(entityId);
    if (!e) return sendJson(res, 200, { ok: false, error: 'Pick a phone first.' });
    const serial = entitySerial(e);
    if (!e.online || !serial) return sendJson(res, 200, { ok: false, error: 'Connect the phone to this Mac first (USB or Wi-Fi), then try again.' });
    if (fileTransfer.state === 'uploading' || fileTransfer.state === 'pushing') {
      return sendJson(res, 409, { ok: false, error: 'Another file is already being sent. Wait for it to finish.' });
    }
    const uploadsDir = path.join(DATA_DIR, 'uploads');
    try { fs.mkdirSync(uploadsDir, { recursive: true }); } catch {
      return sendJson(res, 200, { ok: false, error: 'Couldn’t make an upload folder.' });
    }
    const tmp = path.join(uploadsDir, `send-${Date.now()}-${crypto.randomBytes(4).toString('hex')}-${name}`);
    const maxBytes = 2 * 1024 * 1024 * 1024;
    const declared = Number(req.headers['content-length']) || 0;
    if (declared > maxBytes) return sendJson(res, 413, { ok: false, error: 'That file is too large (2 GB max).' });
    fileTransfer = {
      state: 'uploading', name, pct: 0, bytes: 0, total: declared > 0 ? declared : 0,
      entityId: e.id, error: '', message: '', at: now(),
    };
    broadcastSoon();
    let received = 0;
    let lastProgressAt = 0;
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
          } else {
            received = size;
            resolve();
          }
        };
        req.on('data', (chunk) => {
          size += chunk.length;
          if (size > maxBytes) {
            const err = new Error('Upload is too large.');
            err.code = 'TOO_LARGE';
            finish(err);
            return;
          }
          const t = now();
          if (t - lastProgressAt > 150) {
            lastProgressAt = t;
            fileTransfer = {
              ...fileTransfer,
              state: 'uploading',
              bytes: size,
              total: declared > 0 ? declared : size,
              pct: declared > 0 ? Math.min(100, Math.floor((size / declared) * 100)) : 0,
              at: t,
            };
            broadcastSoon();
          }
        });
        req.on('aborted', () => finish(new Error('Upload was interrupted.')));
        req.on('error', finish);
        ws.on('error', finish);
        ws.on('finish', () => finish());
        req.pipe(ws);
      });
    } catch (err) {
      if (err?.code === 'TOO_LARGE') {
        setFileTransfer({ state: 'error', error: 'That file is too large (2 GB max).' });
        return sendJson(res, 413, { ok: false, error: 'That file is too large (2 GB max).' });
      }
      setFileTransfer({ state: 'error', error: 'The file upload was interrupted.' });
      return sendJson(res, 400, { ok: false, error: 'The file upload was interrupted.' });
    }
    const remote = `/sdcard/Download/${name}`;
    const busyKeys = ['usb:' + serial, 'net:' + serial];
    for (const k of busyKeys) setBusy(k, 'Sending file');
    setFileTransfer({ state: 'pushing', pct: 100, bytes: received, total: received });
    let pushed;
    try {
      pushed = await adb(['-s', serial, 'push', tmp, remote], 600000);
    } finally {
      try { fs.rmSync(tmp, { force: true }); } catch {}
      for (const k of busyKeys) clearBusy(k);
    }
    if (!pushed.ok) {
      const error = `Couldn’t send ${name} to ${e.name}.`;
      log('warn', error);
      setFileTransfer({ state: 'error', error });
      return sendJson(res, 200, { ok: false, error });
    }
    const message = `Sent ${name} to ${e.name} (Downloads).`;
    log('ok', message);
    setFileTransfer({ state: 'done', pct: 100, bytes: received, total: received, message });
    sendJson(res, 200, { ok: true, message, name, remote, bytes: received });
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
  if (p === '/api/photo') {
    if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, 405, { ok: false, error: 'Use GET /api/photo?path=…' });
    const entityId = (url.searchParams.get('entityId') || url.searchParams.get('id') || '').trim();
    streamPhotoTo(res, req, entityId, url.searchParams.get('path') || '');
    return;
  }
  if (p.startsWith('/api/clip/')) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, 405, { ok: false, error: 'Use GET /api/clip/<id>.' });
    let id = '';
    try { id = decodeURIComponent(p.slice('/api/clip/'.length)); } catch { return sendJson(res, 400, { ok: false, error: 'Bad clip id.' }); }
    const clip = findImageClip(id);
    if (!clip) return sendJson(res, 404, { ok: false, error: 'That clipboard image is no longer available.' });
    fs.readFile(path.join(CLIPS_DIR, clip.file), (err, data) => {
      if (err) { res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('Not found'); return; }
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store', 'Content-Length': data.length });
      res.end(req.method === 'HEAD' ? '' : data);
    });
    return;
  }
  if (p === '/api/action') {
    if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'Use POST /api/action with a JSON body.' });
    if (config.settings.requireToken && !isSameOriginBrowserRequest(req) && !requestHasValidApiToken(req)) {
      return sendJson(res, 401, { ok: false, error: 'This action needs the API token. Use the token from the api-token file as an Authorization: Bearer header.' });
    }
    const parsed = await readJsonBody(req);
    if (!parsed.ok) return sendJson(res, parsed.status, { ok: false, error: parsed.error });
    const body = parsed.body;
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
let updateTimer = null;
let startedAt = now();

function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  clearInterval(tickTimer); clearInterval(keepTimer); clearInterval(idleTimer); clearInterval(updateTimer);
  for (const rec of recordings.values()) { try { rec.proc.kill('SIGINT'); } catch {} }
  recordings.clear();
  for (const id of [...bridges.keys()]) closeBridge(id);
  saveConfigNow();
  if (mobileStateTimer) { clearTimeout(mobileStateTimer); mobileStateTimer = null; }
  if (qrPairingTimer) { clearInterval(qrPairingTimer); qrPairingTimer = null; }
  for (const client of [...mobileSseClients]) dropMobileSseClient(client);
  try { mobileServer?.close(); } catch {}
  try { discoverySocket?.close(); } catch {}
  discoverySocket = null;
  try { server.close(); } catch {}
  for (const res of clients) { try { res.end(); } catch {} }
  setTimeout(() => process.exit(code), 80);
}

async function startup() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  migrateMobileTokensAtRest();
  ensureApiToken();
  saveConfigNow(); // keep the phone link code and known phones on disk from the first run
  await readMacDetails();
  lastPrimaryIp = primaryLanAddress();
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
  checkForUpdate().catch(() => {});
  updateTimer = setInterval(() => { checkForUpdate().catch(() => {}); }, UPDATE_INTERVAL_MS);
  await tick();
  if (adbFound) startupReconnect();

  tickTimer = setInterval(() => { tick().catch(() => {}); }, 1000);
  setInterval(() => { if (now() - historyTrimmedAt >= 24 * 60 * 60 * 1000) trimHistoryNow(); }, 60 * 60 * 1000);
  keepTimer = setInterval(async () => {
    if (!adbFound || updating || isPaused(config.settings, now())) return;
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
