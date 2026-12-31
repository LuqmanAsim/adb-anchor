// Pure core rules of the ADB Anchor helper: parsing, config, entities, diagnosis and stats.
// Kept separate from server.mjs so unit tests can exercise them without starting a server.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { normalizeRules } from './rules.mjs';

export const isNetworkSerial = (s) => s.includes(':') && !s.startsWith('emulator-');
export const isLoopbackSerial = (s) => /^127\.0\.0\.1:\d+$/.test(s);

export function parseDevices(out) {
  const list = [];
  for (const line of String(out || '').split('\n')) {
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

export const SETTINGS_DEFAULTS = {
  keepRunning: false, launchAtLogin: false, notify: true, webhookUrl: '', shotsDir: '',
  keepPairing: false, autoWireless: false, requireToken: false, pausedUntil: 0, notificationsMutedUntil: 0,
  clipboardSync: false, allowRemoteUnlock: false, mutedApps: [],
};
export const CLIPBOARD_MAX = 20;
export const CLIPBOARD_TEXT_MAX = 100000;
export const CLIP_MAX_BYTES = 5 * 1024 * 1024;
export const CLIP_STORE_MAX_BYTES = 20 * 1024 * 1024;

export const PHOTO_ROOTS = ['/sdcard/DCIM/Camera', '/sdcard/Pictures', '/sdcard/Pictures/Screenshots', '/sdcard/DCIM/Screenshots'];

/** First 4–8 digit standalone number across the given texts (OTP / verification codes). */
export function findOtpCode(...texts) {
  for (const value of texts) {
    const m = /\b\d{4,8}\b/.exec(typeof value === 'string' ? value : '');
    if (m) return m[0];
  }
  return '';
}
export const PHOTO_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.heic', '.heif'];

/** A phone photo path must sit under an allow-listed root, stay free of .. and shell-hostile characters. */
export function normalizePhotoPath(raw) {
  if (typeof raw !== 'string') return null;
  const value = raw.trim();
  if (!value || value.length > 512) return null;
  if (!value.startsWith('/')) return null;
  if (value.includes('..') || value.includes('//')) return null;
  if (!/^[A-Za-z0-9._/\-]+$/.test(value)) return null;
  if (!PHOTO_ROOTS.some((root) => value.startsWith(root + '/'))) return null;
  const base = value.slice(value.lastIndexOf('/') + 1);
  if (!base || base === '.' || base === '..') return null;
  const lower = base.toLowerCase();
  if (!PHOTO_EXTENSIONS.some((ext) => lower.endsWith(ext))) return null;
  return value;
}

export function sanitizeUploadName(raw) {
  const base = path.basename(String(raw ?? '').replace(/\\/g, '/').trim());
  const cleaned = base
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[^A-Za-z0-9._()\- ]/g, '_')
    .replace(/^\.+/, '')
    .trim()
    .slice(0, 160);
  if (!cleaned || cleaned === '.' || cleaned === '..') return 'file';
  return cleaned;
}

export function normalizeMutedApps(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const value of raw) {
    const pkg = normalizePackageName(value);
    if (pkg && !out.includes(pkg)) out.push(pkg);
  }
  return out;
}

/** Keep a valid clipboard entry, or return null. Image files carry a basename inside clips/. */
export function normalizeClipboardEntry(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const id = typeof raw.id === 'string' ? raw.id.trim().slice(0, 80) : '';
  const kind = raw.kind === 'image' ? 'image' : 'text';
  const source = raw.source === 'phone' ? 'phone' : 'mac';
  const at = Number.isFinite(Number(raw.at)) && Number(raw.at) > 0 ? Number(raw.at) : 0;
  if (!id || !at) return null;
  if (kind === 'image') {
    const file = typeof raw.file === 'string' ? path.basename(raw.file).slice(0, 120) : '';
    if (!file || !/^[A-Za-z0-9._-]+$/.test(file)) return null;
    const w = Number.isFinite(Number(raw.w)) ? Math.max(0, Math.round(Number(raw.w))) : 0;
    const h = Number.isFinite(Number(raw.h)) ? Math.max(0, Math.round(Number(raw.h))) : 0;
    return { id, kind, source, text: '', file, w, h, at };
  }
  const text = typeof raw.text === 'string' ? raw.text.slice(0, CLIPBOARD_TEXT_MAX) : '';
  return { id, kind, source, text, at };
}

/** Add a clip to the newest-first history ring and trim it to max entries. */
export function pushClipboardEntry(history, entry, max = CLIPBOARD_MAX) {
  const list = Array.isArray(history) ? history : [];
  const clean = normalizeClipboardEntry(entry);
  if (!clean) return list.slice(0, max);
  const without = list.filter((item) => item && item.id !== clean.id);
  return [clean, ...without].slice(0, Math.max(1, Math.min(200, max)));
}
export const HISTORY_DAYS_DEFAULT = 90;
export const HISTORY_MAX_LINES = 20000;
export const HEAL_ACTIONS = ['reconnect', 'restartAdb', 'refreshMdns', 'rePairHint'];

export function normalizeHealStats(raw) {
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

const timestampOrZero = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : 0);

export function normalizeSettings(raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  return {
    keepRunning: s.keepRunning === true,
    launchAtLogin: s.launchAtLogin === true,
    notify: s.notify !== false,
    webhookUrl: typeof s.webhookUrl === 'string' ? s.webhookUrl.trim().slice(0, 2048) : SETTINGS_DEFAULTS.webhookUrl,
    shotsDir: typeof s.shotsDir === 'string' ? s.shotsDir.trim().slice(0, 1024) : SETTINGS_DEFAULTS.shotsDir,
    keepPairing: s.keepPairing === true,
    autoWireless: s.autoWireless === true,
    requireToken: s.requireToken === true,
    pausedUntil: timestampOrZero(s.pausedUntil),
    notificationsMutedUntil: timestampOrZero(s.notificationsMutedUntil),
    clipboardSync: s.clipboardSync === true,
    allowRemoteUnlock: s.allowRemoteUnlock === true,
    mutedApps: normalizeMutedApps(s.mutedApps),
  };
}

export function isPaused(settings, at = Date.now()) {
  const until = Number(settings && settings.pausedUntil);
  return Number.isFinite(until) && until > at;
}

export function normalizeDevicePrefs(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out = {};
  for (const [key, value] of Object.entries(raw)) {
    if (!key || !value || typeof value !== 'object') continue;
    const entry = {};
    if (typeof value.nickname === 'string' && value.nickname.trim()) entry.nickname = value.nickname.trim().slice(0, 60);
    if (typeof value.autoWireless === 'boolean') entry.autoWireless = value.autoWireless;
    if (Object.keys(entry).length) out[String(key).slice(0, 128)] = entry;
  }
  return out;
}

export function resolveDeviceKey({ hardwareSerial, adbSerial } = {}) {
  const hw = typeof hardwareSerial === 'string' ? hardwareSerial.trim() : '';
  if (hw) return hw;
  const adb = typeof adbSerial === 'string' ? adbSerial.trim() : '';
  return adb || null;
}

export function devicePrefsFor(devices, keys = []) {
  if (!devices || typeof devices !== 'object') return null;
  for (const key of keys) {
    if (key && devices[key]) return devices[key];
  }
  return null;
}

function normalizeApiTokenHash(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  if (typeof raw.salt !== 'string' || !raw.salt || typeof raw.hash !== 'string' || !/^[0-9a-f]{64}$/i.test(raw.hash)) return null;
  return { algorithm: 'sha256', salt: raw.salt, hash: raw.hash.toLowerCase() };
}

export function normalizeConfig(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const days = Number(r.historyDays);
  return {
    endpoints: r.endpoints && typeof r.endpoints === 'object' && !Array.isArray(r.endpoints) ? r.endpoints : {},
    selectedId: r.selectedId || null,
    epSeq: r.epSeq || 0,
    knownUsb: Array.isArray(r.knownUsb) ? r.knownUsb : [],
    mobileCode: /^\d{6}$/.test(r.mobileCode || '') ? r.mobileCode : null,
    mobileTokens: r.mobileTokens && typeof r.mobileTokens === 'object' ? r.mobileTokens : {},
    apiTokenHash: normalizeApiTokenHash(r.apiTokenHash),
    settings: normalizeSettings(r.settings),
    healStats: normalizeHealStats(r.healStats),
    devices: normalizeDevicePrefs(r.devices),
    historyDays: Number.isFinite(days) ? Math.max(1, Math.min(3650, Math.round(days))) : HISTORY_DAYS_DEFAULT,
    setupDone: r.setupDone === true,
    pairing: r.pairing && typeof r.pairing === 'object' && !Array.isArray(r.pairing) ? r.pairing : {},
    rules: normalizeRules(r.rules),
  };
}

export function loadConfigFile(file) {
  try {
    return normalizeConfig(JSON.parse(fs.readFileSync(file, 'utf8')));
  } catch {
    return normalizeConfig(null);
  }
}

export function saveConfigFile(file, config) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(config, null, 2));
}

export function parseSemver(value) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(String(value || '').trim());
  if (!m) return null;
  return {
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
    prerelease: m[4] ? m[4].split('.') : [],
  };
}

export function compareSemver(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return null;
  for (const key of ['major', 'minor', 'patch']) {
    if (pa[key] !== pb[key]) return pa[key] > pb[key] ? 1 : -1;
  }
  if (!pa.prerelease.length && !pb.prerelease.length) return 0;
  if (!pa.prerelease.length) return 1;
  if (!pb.prerelease.length) return -1;
  const len = Math.max(pa.prerelease.length, pb.prerelease.length);
  for (let i = 0; i < len; i++) {
    const x = pa.prerelease[i];
    const y = pb.prerelease[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    if (x === y) continue;
    const nx = /^\d+$/.test(x);
    const ny = /^\d+$/.test(y);
    if (nx && ny) return Number(x) > Number(y) ? 1 : -1;
    if (nx !== ny) return nx ? -1 : 1;
    return x > y ? 1 : -1;
  }
  return 0;
}

export function hashTokenWithSalt(token, salt) {
  return crypto.createHash('sha256').update(`${salt}:${token}`).digest('hex');
}

export function createTokenHash(token, salt = crypto.randomBytes(16).toString('hex')) {
  return { algorithm: 'sha256', salt, hash: hashTokenWithSalt(token, salt) };
}

export function verifyTokenHash(token, stored) {
  if (typeof token !== 'string' || !token || !stored || typeof stored !== 'object') return false;
  if (typeof stored.salt !== 'string' || typeof stored.hash !== 'string' || !/^[0-9a-f]{64}$/i.test(stored.hash)) return false;
  const actual = Buffer.from(hashTokenWithSalt(token, stored.salt), 'hex');
  const expected = Buffer.from(stored.hash, 'hex');
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

export function hashOpaqueToken(token) {
  return crypto.createHash('sha256').update(String(token || '')).digest('hex');
}

export const MCP_SCOPES = ['read', 'device', 'files', 'dangerous'];
export const MCP_DEFAULT_SCOPES = ['read', 'device'];

export function parseMcpScopes(raw) {
  if (raw === undefined || raw === null) return [...MCP_DEFAULT_SCOPES];
  const text = Array.isArray(raw) ? raw.join(',') : String(raw);
  const wanted = new Set(text.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean));
  return MCP_SCOPES.filter((scope) => wanted.has(scope));
}

const DEEP_LINK_UNSAFE_SCHEMES = new Set([
  'file', 'content', 'javascript', 'data', 'about', 'blob', 'intent', 'android.resource',
  'ftp', 'ftps', 'mailto', 'tel', 'sms', 'market',
]);

export function normalizeDeepLink(raw) {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (!s || s.length > 2048) return null;
  if (/[\s\x00-\x1f\x7f]/.test(s)) return null;
  const m = /^([a-z][a-z0-9+.-]*):\/\//i.exec(s);
  if (!m) return null;
  const scheme = m[1].toLowerCase();
  if (DEEP_LINK_UNSAFE_SCHEMES.has(scheme)) return null;
  if (!s.slice(m[0].length)) return null;
  try {
    const u = new URL(s);
    if (scheme === 'http' || scheme === 'https') {
      if (!u.host) return null;
    } else if (!u.host && (!u.pathname || u.pathname === '/')) {
      return null;
    }
  } catch {
    return null;
  }
  return s;
}

export function normalizePackageName(raw) {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (!s || s.length > 255) return null;
  return /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)+$/.test(s) ? s : null;
}

export const INPUT_KEYEVENTS = ['HOME', 'BACK', 'ENTER', 'TAB', 'DEL', 'APP_SWITCH', 'POWER'];

export function normalizeKeyEvent(raw) {
  const s = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
  return INPUT_KEYEVENTS.includes(s) ? s : null;
}

export function normalizeInputText(raw) {
  const s = typeof raw === 'string' ? raw : '';
  if (!s.trim() || s.length > 500 || /[\x00-\x1f\x7f]/.test(s)) return null;
  return /^[\p{L}\p{N} .,_@:+\-]+$/u.test(s) ? s : null;
}

export function normalizeRemotePath(raw) {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (!s || s.length > 1024 || !s.startsWith('/')) return null;
  if (/[\x00-\x1f\x7f]/.test(s)) return null;
  const parts = s.split('/');
  if (parts.some((p) => p === '..')) return null;
  const base = parts[parts.length - 1];
  if (!base || base === '.') return null;
  return s;
}

export const HISTORY_KINDS = new Set(['drop', 'heal', 'fail', 'connect', 'agent']);
export const DAY_MS = 24 * 60 * 60 * 1000;
export const WEEK_MS = 7 * DAY_MS;

const AGENT_ARG_KEY_RE = /token|secret|password|authorization|api[-_]?key|^code$|^text$/i;

export function redactAgentArgs(toolName, rawArgs) {
  if (!rawArgs || typeof rawArgs !== 'object' || Array.isArray(rawArgs)) return {};
  const redactSensitive = toolName === 'input_text' || toolName === 'input';
  const scrubString = (value) => {
    let s = String(value);
    s = s.replace(/([?&](?:token|code|access_token|api_key)=)[^&\s]+/gi, '$1[redacted]');
    return s.length > 200 ? `${s.slice(0, 200)}…` : s;
  };
  const clean = (value, depth) => {
    if (value === null || value === undefined) return value === null ? null : undefined;
    if (typeof value === 'number' || typeof value === 'boolean') return value;
    if (typeof value === 'string') return scrubString(value);
    if (depth >= 2) return '[truncated]';
    if (Array.isArray(value)) return value.slice(0, 20).map((item) => clean(item, depth + 1));
    if (typeof value === 'object') {
      const out = {};
      for (const [key, item] of Object.entries(value).slice(0, 30)) {
        if (AGENT_ARG_KEY_RE.test(key) || (redactSensitive && (key === 'value' || key === 'text'))) out[key] = '[redacted]';
        else {
          const cleaned = clean(item, depth + 1);
          if (cleaned !== undefined) out[key] = cleaned;
        }
      }
      return out;
    }
    return undefined;
  };
  const result = {};
  for (const [key, value] of Object.entries(rawArgs).slice(0, 30)) {
    if (AGENT_ARG_KEY_RE.test(key) || (redactSensitive && (key === 'value' || key === 'text'))) {
      result[key] = '[redacted]';
    } else {
      const cleaned = clean(value, 0);
      if (cleaned !== undefined) result[key] = cleaned;
    }
  }
  return result;
}

export function parseHistory(text) {
  return String(text || '')
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      try {
        const row = JSON.parse(line);
        if (row.ts === null || row.ts === undefined || row.ts === '') return null;
        const base = { ts: Number(row.ts), entity: String(row.entity || 'unknown'), kind: String(row.kind || '') };
        if (base.kind === 'agent') {
          if (typeof row.client === 'string' && row.client) base.client = row.client;
          if (typeof row.tool === 'string' && row.tool) base.tool = row.tool;
          if (row.args && typeof row.args === 'object' && !Array.isArray(row.args)) base.args = row.args;
          if (typeof row.ok === 'boolean') base.ok = row.ok;
          if (typeof row.error === 'string' && row.error) base.error = row.error;
          if (row.ms !== undefined && Number.isFinite(Number(row.ms))) base.ms = Number(row.ms);
        }
        return base;
      } catch { return null; }
    })
    .filter((row) => row && Number.isFinite(row.ts) && row.entity && HISTORY_KINDS.has(row.kind));
}

export function trimHistory(rows = [], { historyDays = HISTORY_DAYS_DEFAULT, at = Date.now(), maxLines = HISTORY_MAX_LINES } = {}) {
  const days = Math.max(1, Number(historyDays) || HISTORY_DAYS_DEFAULT);
  const cutoff = at - days * DAY_MS;
  const kept = rows.filter((r) => r && Number.isFinite(Number(r.ts)) && Number(r.ts) >= cutoff);
  return kept.length > maxLines ? kept.slice(kept.length - maxLines) : kept;
}

export function csvCell(value) {
  const s = String(value === null || value === undefined ? '' : value);
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

export function historyToCsv(rows = []) {
  const lines = ['time,entity,kind'];
  for (const r of rows) {
    if (!r) continue;
    const ts = Number(r.ts);
    const time = Number.isFinite(ts) ? new Date(ts).toISOString() : '';
    lines.push([time, csvCell(r.entity), csvCell(r.kind)].join(','));
  }
  return lines.join('\n') + '\n';
}

// adb_allowed_connection_time is milliseconds (604800000 = 7 days, 0 = never expires).
export function parseAllowedConnectionTime(text) {
  const s = String(text === null || text === undefined ? '' : text).trim();
  if (!/^\d+$/.test(s)) return null;
  const ms = Number(s);
  return Number.isFinite(ms) ? ms : null;
}

export function pairingInfoFromMs(ms, at = Date.now()) {
  if (!Number.isFinite(ms) || ms <= 0) return { allowedMs: Number.isFinite(ms) && ms === 0 ? 0 : null, expiresAt: null, expiresInDays: null, neverExpires: ms === 0 };
  return { allowedMs: ms, expiresAt: at + ms, expiresInDays: Math.ceil(ms / DAY_MS), neverExpires: false };
}

export function pairingExpiresInDays(expiresAt, at = Date.now()) {
  if (!Number.isFinite(Number(expiresAt))) return null;
  const left = Number(expiresAt) - at;
  if (left <= 0) return 0;
  return Math.ceil(left / DAY_MS);
}

export function redactDiagnosticsConfig(config = {}) {
  const copy = JSON.parse(JSON.stringify(config && typeof config === 'object' ? config : {}));
  if (copy.apiTokenHash) copy.apiTokenHash = '[redacted]';
  if (copy.mobileTokens && typeof copy.mobileTokens === 'object') {
    copy.mobileTokens = Object.fromEntries(Object.keys(copy.mobileTokens).map((k) => [k, { redacted: true }]));
  }
  if (copy.settings && typeof copy.settings === 'object') {
    const url = copy.settings.webhookUrl;
    if (url) {
      try {
        const u = new URL(url);
        copy.settings.webhookUrl = `${u.protocol}//${u.host}/[redacted]`;
      } catch { copy.settings.webhookUrl = '[redacted]'; }
    }
  }
  const scrub = (obj) => {
    if (!obj || typeof obj !== 'object') return;
    for (const [k, v] of Object.entries(obj)) {
      if (/token|secret|password|authorization|apikey|api_key/i.test(k) && typeof v === 'string') obj[k] = '[redacted]';
      else if (v && typeof v === 'object') scrub(v);
    }
  };
  scrub(copy);
  return copy;
}

export function computeStatsFrom(history = [], at = Date.now()) {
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
    if (e.ts < from7d) continue;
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

export function nameFromInfo(info) {
  if (!info) return '';
  if (info.marketName) return info.marketName;
  if (!info.model) return '';
  const brand = info.brand || '';
  if (brand && !info.model.toUpperCase().startsWith(brand.toUpperCase())) return `${brand} ${info.model}`;
  return info.model;
}

export function buildEntitiesFrom({ rawDevices = [], serialMeta = new Map(), endpoints = {}, bridges = new Map(), busy = new Map(), save = () => {} }) {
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
  for (const ep of Object.values(endpoints)) {
    const liveBridge = bridges.get(ep.id);
    const bridgeSerial = liveBridge ? `127.0.0.1:${liveBridge.port}` : null;
    const directSerial = `${ep.host}:${ep.port}`;
    const netDevs = rawDevices.filter((d) => isNetworkSerial(d.serial) && (d.serial === directSerial || (bridgeSerial && d.serial === bridgeSerial)));
    const active = netDevs.find((d) => d.state === 'device') || netDevs.find((d) => d.state === 'unauthorized') || netDevs.find((d) => d.state === 'offline') || null;
    const activeInfo = active && active.state === 'device' ? serialMeta.get(active.serial)?.info : null;
    let id = ep.androidId ? 'dev:' + ep.androidId : null;
    if (!id) {
      const foundAid = activeInfo?.androidId;
      if (foundAid) { ep.androidId = foundAid; id = 'dev:' + foundAid; save(); }
    }
    if (!id) {
      // Match a wired phone that shares the same Wi-Fi address (and has no endpoint yet)
      const candidates = [...map.values()].filter((e) => e.kind === 'phone' && e.wired && e.ip === ep.host && (!e.endpoint || e.endpoint.id === ep.id));
      const target = candidates.length ? candidates[0] : null;
      if (target) {
        id = target.id;
        if (target.androidId) { ep.androidId = target.androidId; save(); }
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
    const owned = Object.values(endpoints).some((ep) => d.serial === `${ep.host}:${ep.port}`);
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

export const diagCause = (code, severity, title, detail) => ({ code, severity, title, detail });

export function diagnoseGlobalCore({
  adbFound = false,
  adbVersion = '',
  serverOk = false,
  serverError = '',
  entities = [],
  serverOwner = { at: 0, listeners: [], error: '' },
  mdns = { at: 0, services: [], error: '' },
} = {}) {
  const causes = [];
  const owner = serverOwner || { at: 0, listeners: [], error: '' };
  const listeners = Array.isArray(owner.listeners) ? owner.listeners : [];
  const services = Array.isArray(mdns?.services) ? mdns.services : [];
  if (!adbFound) {
    causes.push(diagCause('adb-missing', 'error', 'ADB isn’t installed',
      'ADB Anchor couldn’t find adb on this Mac. Install Android platform-tools or set ADB_PATH, then reopen the app.'));
  }
  const isAdbCommand = (command) => {
    const name = String(command || '').trim();
    return /^adb(\b|$)/i.test(name) || /(^|\/)adb$/i.test(name);
  };
  const foreign = listeners.filter((l) => !isAdbCommand(l.command));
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
      serverOwner: listeners.length ? listeners[0] : null,
      serverListeners: listeners,
      ownerCheckedAt: owner.at || null,
      ownerError: owner.error || '',
    },
    mdns: {
      checkedAt: mdns?.at || null,
      error: mdns?.error || '',
      services: services.map((s) => ({ ...s })),
    },
  };
}

export function diagnoseDeviceCore(e, mdnsServices = [], {
  endpoints = {},
  getReach = () => null,
  failForEndpoint = () => null,
  now = () => Date.now(),
} = {}) {
  const causes = [];
  const push = (code, severity, title, detail) => {
    if (!causes.some((c) => c.code === code)) causes.push(diagCause(code, severity, title, detail));
  };
  const wiredState = e.wired?.state || null;
  const ep = e.endpoint || null;
  const epConfig = ep ? endpoints[ep.id] : null;
  const netStates = [ep?.state, ...(e.network || []).map((n) => n.state)].filter(Boolean);
  const anyUnauth = wiredState === 'unauthorized' || netStates.includes('unauthorized');
  const anyOffline = wiredState === 'offline' || netStates.includes('offline');
  const fail = ep ? failForEndpoint(ep.id) : null;
  const reach = ep ? getReach(ep.id) : null;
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
    const connectServices = (mdnsServices || []).filter((s) => s.type === 'connect' && s.host === ep.host);
    const newPort = connectServices.find((s) => s.port !== ep.port);
    if (ep.enabled && ep.state !== 'device' && newPort) {
      push('port-changed', 'warn', 'The wireless debugging port changed',
        `The phone is advertising port ${newPort.port}, but ADB Anchor has port ${ep.port} saved. Use the new address shown on the phone’s Wireless debugging screen.`);
    }
    const pairing = (mdnsServices || []).filter((s) => s.type === 'pairing' && s.host === ep.host);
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
    const r = getReach(ep.id);
    const current = r && r.host === ep.host && r.port === ep.port ? r : null;
    return { checkedAt: current?.at || null, reachable: current ? current.reachable : null };
  })() : null;

  return { ok: causes.length === 0, causes, endpoint: reachInfo };
}
