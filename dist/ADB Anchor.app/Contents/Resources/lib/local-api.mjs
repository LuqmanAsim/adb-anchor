// Shared zero-dependency client for ADB Anchor's localhost API. Used by bin/adbanchor and mcp.mjs.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const DEFAULT_BASE_URL = 'http://127.0.0.1:47823';

export function apiTokenFile(env = process.env) {
  const home = (env.HOME || '').trim() || os.homedir();
  return path.join(home, 'Library', 'Application Support', 'ADB Anchor', 'api-token');
}

export function readApiToken(env = process.env) {
  const direct = typeof env.ADB_ANCHOR_TOKEN === 'string' ? env.ADB_ANCHOR_TOKEN.trim() : '';
  if (direct) return direct;
  const candidate = typeof env.ADB_ANCHOR_TOKEN_FILE === 'string' && env.ADB_ANCHOR_TOKEN_FILE.trim()
    ? env.ADB_ANCHOR_TOKEN_FILE.trim()
    : apiTokenFile(env);
  try { return fs.readFileSync(candidate, 'utf8').trim(); } catch { return ''; }
}

export class ApiError extends Error {
  constructor(message, { status = 0, body = null } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.body = body;
  }
}

export class UsageError extends Error {
  constructor(message) {
    super(message);
    this.name = 'UsageError';
  }
}

export function apiBaseUrl(env = process.env) {
  const raw = (env.ADB_ANCHOR_URL || '').trim()
    || `http://127.0.0.1:${(env.ADB_ANCHOR_PORT || '47823').trim()}`;
  return raw.replace(/\/+$/, '');
}

export async function apiRequest(pathname, { method = 'GET', body, timeoutMs = 10000, base = apiBaseUrl(), env = process.env } = {}) {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, Math.max(1, timeoutMs));
  let res;
  let text;
  try {
    const headers = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const token = readApiToken(env);
    if (token) headers.Authorization = `Bearer ${token}`;
    res = await fetch(base + pathname, {
      method,
      headers: Object.keys(headers).length ? headers : undefined,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
    text = await res.text();
  } catch (e) {
    if (timedOut) throw new ApiError(`Timed out after ${timeoutMs}ms waiting for ADB Anchor at ${base}.`);
    throw new ApiError(`Could not reach ADB Anchor at ${base}. Is it running?`);
  } finally {
    clearTimeout(timer);
  }
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new ApiError(`ADB Anchor returned an invalid response (HTTP ${res.status}).`, { status: res.status });
  }
  if (!res.ok) {
    const message = json && typeof json.error === 'string' && json.error.trim()
      ? json.error.trim()
      : `ADB Anchor returned HTTP ${res.status}.`;
    throw new ApiError(message, { status: res.status, body: json });
  }
  return json;
}


export async function apiText(pathname, { method = 'GET', timeoutMs = 10000, base = apiBaseUrl(), env = process.env } = {}) {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, Math.max(1, timeoutMs));
  try {
    const token = readApiToken(env);
    const headers = token ? { Authorization: `Bearer ${token}` } : undefined;
    const res = await fetch(base + pathname, { method, headers, signal: controller.signal });
    const text = await res.text();
    if (!res.ok) {
      let message = `ADB Anchor returned HTTP ${res.status}.`;
      try {
        const json = JSON.parse(text);
        if (json && typeof json.error === 'string' && json.error.trim()) message = json.error.trim();
      } catch {}
      throw new ApiError(message, { status: res.status });
    }
    return text;
  } catch (e) {
    if (e instanceof ApiError) throw e;
    if (timedOut) throw new ApiError(`Timed out after ${timeoutMs}ms waiting for ADB Anchor at ${base}.`);
    throw new ApiError(`Could not reach ADB Anchor at ${base}. Is it running?`);
  } finally {
    clearTimeout(timer);
  }
}

export function snapshot({ base = apiBaseUrl(), timeoutMs = 10000 } = {}) {
  return apiRequest('/api/snapshot', { base, timeoutMs });
}

export function version({ base = apiBaseUrl(), timeoutMs = 10000 } = {}) {
  return apiRequest('/api/version', { base, timeoutMs });
}

export async function action(body, { base = apiBaseUrl(), timeoutMs = 30000 } = {}) {
  const res = await apiRequest('/api/action', { method: 'POST', body, base, timeoutMs });
  return res && typeof res === 'object' ? res : { ok: false, error: 'The action failed.' };
}

export function waitForDevice({ until = 'device-online', entityId = '', timeoutMs = 30000 } = {}, { base = apiBaseUrl() } = {}) {
  const params = new URLSearchParams();
  params.set('until', until);
  if (entityId) params.set('entityId', entityId);
  params.set('timeoutMs', String(timeoutMs));
  return apiRequest(`/api/wait?${params.toString()}`, {
    base,
    timeoutMs: Math.max(5000, Number(timeoutMs) + 5000),
  });
}

function entityLabel(entity) {
  return entity && (entity.name || entity.id) ? (entity.name ? `${entity.name} (${entity.id})` : entity.id) : 'unknown device';
}

/**
 * Resolve a user-supplied entity reference: exact id, exact name, or a unique
 * case-insensitive name/id substring. With no reference, use the selected entity.
 */
export function resolveEntity(snap, ref = '', { require = true } = {}) {
  const entities = Array.isArray(snap && snap.entities) ? snap.entities : [];
  const wanted = String(ref || '').trim();
  if (!wanted) {
    if (!snap || !snap.selectedId) {
      if (require) throw new ApiError('No device selected. Pass a device id or name.');
      return null;
    }
    const selected = entities.find((e) => e.id === snap.selectedId) || null;
    if (selected) return selected;
    if (require) throw new ApiError('No device selected. Pass a device id or name.');
    return null;
  }
  const exactId = entities.find((e) => e.id === wanted);
  if (exactId) return exactId;
  const lower = wanted.toLowerCase();
  const exactName = entities.filter((e) => String(e.name || '').toLowerCase() === lower);
  if (exactName.length === 1) return exactName[0];
  const partial = entities.filter((e) => String(e.name || '').toLowerCase().includes(lower) || String(e.id || '').toLowerCase().includes(lower));
  if (partial.length === 1) return partial[0];
  if (partial.length > 1) {
    throw new ApiError(`More than one device matches "${wanted}". Use the entity id.`);
  }
  throw new ApiError(`No device matches "${wanted}".`);
}

export { entityLabel };
