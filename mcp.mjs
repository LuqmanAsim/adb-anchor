#!/usr/bin/env node
// ADB Anchor MCP server — zero dependencies, stdio JSON-RPC 2.0 (newline-delimited).
// It is a thin wrapper over the local helper's HTTP API, so the desktop helper must be running.

import path from 'node:path';
import { parseMcpScopes, MCP_SCOPES, redactAgentArgs } from './lib/core.mjs';
import {
  action,
  resolveEntity,
  snapshot,
  version,
  waitForDevice,
} from './lib/local-api.mjs';

const SERVER_NAME = 'adb-anchor';
const SERVER_VERSION = '2.0.0';
const DEFAULT_PROTOCOL_VERSION = '2025-06-18';
const MAX_LINE_BYTES = 8 * 1024 * 1024;

function readAllowSetting(argv = process.argv.slice(2), env = process.env) {
  let raw = env.ADB_ANCHOR_MCP_ALLOW;
  let sawFlag = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--allow') {
      sawFlag = true;
      raw = argv[i + 1] !== undefined ? argv[i + 1] : '';
      i++;
    } else if (argv[i].startsWith('--allow=')) {
      sawFlag = true;
      raw = argv[i].slice('--allow='.length);
    }
  }
  if (!sawFlag && (raw === undefined || raw === null)) raw = undefined;
  return parseMcpScopes(raw);
}

const ALLOWED_SCOPES = new Set(readAllowSetting());

function hasScope(scope) {
  return !scope || ALLOWED_SCOPES.has(scope);
}

function scopeRefusal(scope) {
  return errorResult(
    `This tool requires the "${scope}" MCP scope. Start the MCP server with ADB_ANCHOR_MCP_ALLOW=read,device,files,dangerous (or --allow ...) to enable it.`,
    { requiredScope: scope, allowedScopes: [...ALLOWED_SCOPES] },
  );
}

class RpcError extends Error {
  constructor(code, message, data) {
    super(message);
    this.name = 'RpcError';
    this.code = code;
    this.data = data;
  }
}

class ToolInputError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ToolInputError';
  }
}

function compactEntity(e) {
  return {
    id: e.id,
    kind: e.kind,
    name: e.name || '',
    online: !!e.online,
    status: e.status || 'offline',
    model: e.model || '',
    brand: e.brand || '',
    android: e.android || '',
    ip: e.ip || null,
    battery: e.battery || null,
    wirelessOn: !!e.wirelessOn,
    canWireless: !!e.canWireless,
    saved: !!e.saved,
    busy: e.busy || null,
  };
}

function textResult(payload, isError = false) {
  const result = {
    content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
    structuredContent: payload,
  };
  if (isError) result.isError = true;
  return result;
}

function errorResult(message, extra = {}) {
  return textResult({ ok: false, error: String(message || 'Something went wrong.'), ...extra }, true);
}

function pickDevice(args) {
  if (typeof args.device === 'string') return args.device;
  if (typeof args.entityId === 'string') return args.entityId;
  return '';
}

function optionalText(args, key, fallback = '') {
  if (args[key] === undefined || args[key] === null) return fallback;
  if (typeof args[key] !== 'string') throw new ToolInputError(`${key} must be text.`);
  return args[key];
}

function optionalInt(args, key, { fallback, min, max }) {
  if (args[key] === undefined || args[key] === null) return fallback;
  const value = args[key];
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new ToolInputError(`${key} must be a whole number from ${min} to ${max}.`);
  }
  return value;
}

async function entityFor(args) {
  const snap = await snapshot();
  return resolveEntity(snap, pickDevice(args));
}

async function runAction(payload, timeoutMs) {
  let res;
  try {
    res = await action(payload, { timeoutMs });
  } catch (e) {
    return errorResult(e?.message || 'Could not reach ADB Anchor.');
  }
  if (!res || typeof res !== 'object') return errorResult('ADB Anchor returned an invalid response.');
  return textResult(res, res.ok !== true);
}

const DEVICE_ARG = {
  type: 'string',
  description: 'Device entity id or name. Defaults to the currently selected device.',
};

const TOOLS = [
  {
    name: 'list_devices',
    scope: 'read',
    description: 'List every phone and emulator ADB Anchor can see, plus saved Wi-Fi phones. Includes online state and ids for other tools.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    async run() {
      const snap = await snapshot();
      return textResult({
        ok: true,
        schemaVersion: snap.schemaVersion,
        selectedId: snap.selectedId,
        devices: (snap.entities || []).map(compactEntity),
      });
    },
  },
  {
    name: 'get_status',
    scope: 'read',
    description: 'Get the overall ADB Anchor status: helper version, ADB health, selected device, device summaries, connection stats and phone-link state.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    async run() {
      const [snap, ver] = await Promise.all([snapshot(), version()]);
      const mobile = snap.mobile || {};
      return textResult({
        ok: true,
        version: ver.version,
        schemaVersion: snap.schemaVersion,
        adb: snap.adb,
        selectedId: snap.selectedId,
        devices: (snap.entities || []).map(compactEntity),
        stats: snap.stats,
        mobile: {
          linked: mobile.linked || 0,
          listening: !!mobile.listening,
          address: mobile.address || null,
        },
      });
    },
  },
  {
    name: 'wait_for_device',
    scope: 'read',
    description: 'Wait until a device comes online or goes offline. Returns immediately if the condition is already true; otherwise returns a timeout error after timeoutMs.',
    inputSchema: {
      type: 'object',
      properties: {
        until: {
          type: 'string',
          enum: ['device-online', 'device-offline'],
          default: 'device-online',
          description: 'Condition to wait for. Defaults to device-online.',
        },
        entityId: {
          type: 'string',
          description: 'Entity id to watch. If omitted, device-online means any device and device-offline means none.',
        },
        timeoutMs: {
          type: 'integer',
          minimum: 0,
          maximum: 120000,
          default: 30000,
          description: 'Maximum wait in milliseconds (0–120000). Defaults to 30000.',
        },
      },
      additionalProperties: false,
    },
    async run(args) {
      const until = args.until === undefined ? 'device-online' : args.until;
      if (until !== 'device-online' && until !== 'device-offline') {
        throw new ToolInputError('until must be device-online or device-offline.');
      }
      const timeoutMs = optionalInt(args, 'timeoutMs', { fallback: 30000, min: 0, max: 120000 });
      const entityId = optionalText(args, 'entityId').trim();
      const res = await waitForDevice({ until, entityId, timeoutMs });
      if (!res || res.timedOut || !res.matched) {
        return errorResult(
          `Timed out after ${timeoutMs}ms waiting for ${until}${entityId ? ` (${entityId})` : ''}.`,
          { timedOut: true, until, entityId: entityId || null, timeoutMs, waitedMs: res?.waitedMs ?? timeoutMs },
        );
      }
      return textResult({
        ok: true,
        until: res.until,
        entityId: res.entityId,
        matched: true,
        timedOut: false,
        timeoutMs: res.timeoutMs,
        waitedMs: res.waitedMs,
        entity: res.entity ? compactEntity(res.entity) : null,
      });
    },
  },
  {
    name: 'wifi_on',
    scope: 'device',
    description: 'Turn wireless ADB on for a phone, then connect to it over Wi-Fi. The phone needs to be connected once over USB first.',
    inputSchema: {
      type: 'object',
      properties: { device: DEVICE_ARG },
      additionalProperties: false,
    },
    async run(args) {
      const ent = await entityFor(args);
      return runAction({ type: 'wireless', entityId: ent.id, on: true }, 45000);
    },
  },
  {
    name: 'wifi_off',
    scope: 'device',
    description: 'Turn wireless ADB off for a phone and disconnect its Wi-Fi link.',
    inputSchema: {
      type: 'object',
      properties: { device: DEVICE_ARG },
      additionalProperties: false,
    },
    async run(args) {
      const ent = await entityFor(args);
      return runAction({ type: 'wireless', entityId: ent.id, on: false }, 45000);
    },
  },
  {
    name: 'reconnect',
    scope: 'device',
    description: 'Reconnect a phone over USB or Wi-Fi without restarting the whole ADB server.',
    inputSchema: {
      type: 'object',
      properties: { device: DEVICE_ARG },
      additionalProperties: false,
    },
    async run(args) {
      const ent = await entityFor(args);
      return runAction({ type: 'reconnect', entityId: ent.id }, 30000);
    },
  },
  {
    name: 'restart_adb',
    scope: 'device',
    description: 'Restart the ADB server and let ADB Anchor reconnect saved phones.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    async run() {
      return runAction({ type: 'restart-adb' }, 45000);
    },
  },
  {
    name: 'install_apk',
    scope: 'device',
    description: 'Install an APK on a connected phone. With no path, installs the bundled ADB Anchor phone companion APK.',
    inputSchema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: 'Path to an .apk file. Relative paths resolve from the MCP server process working directory.',
        },
        device: DEVICE_ARG,
      },
      additionalProperties: false,
    },
    async run(args) {
      const ent = await entityFor(args);
      const rawPath = optionalText(args, 'path').trim();
      if (rawPath) {
        return runAction({ type: 'install-apk', entityId: ent.id, path: path.resolve(rawPath) }, 125000);
      }
      return runAction({ type: 'install-mobile', entityId: ent.id }, 125000);
    },
  },
  {
    name: 'screenshot',
    scope: 'device',
    description: 'Take a screenshot on a connected phone or emulator and save it to ~/Desktop (or the configured shotsDir). Returns the saved file path.',
    inputSchema: {
      type: 'object',
      properties: { device: DEVICE_ARG },
      additionalProperties: false,
    },
    async run(args) {
      const ent = await entityFor(args);
      return runAction({ type: 'screenshot', entityId: ent.id }, 30000);
    },
  },
  {
    name: 'start_recording',
    scope: 'device',
    description: 'Start recording the screen of a connected phone to an MP4 on the phone. Call stop_recording to save it to ~/Desktop (or the configured shotsDir).',
    inputSchema: {
      type: 'object',
      properties: { device: DEVICE_ARG },
      additionalProperties: false,
    },
    async run(args) {
      const ent = await entityFor(args);
      return runAction({ type: 'record', op: 'start', entityId: ent.id }, 30000);
    },
  },
  {
    name: 'stop_recording',
    scope: 'device',
    description: 'Stop the screen recording on a phone, pull the MP4 to ~/Desktop (or the configured shotsDir), and return the saved file path.',
    inputSchema: {
      type: 'object',
      properties: { device: DEVICE_ARG },
      additionalProperties: false,
    },
    async run(args) {
      const ent = await entityFor(args);
      return runAction({ type: 'record', op: 'stop', entityId: ent.id }, 90000);
    },
  },
  {
    name: 'mirror',
    scope: 'device',
    description: 'Open the phone screen in a scrcpy window using the adb server ADB Anchor already runs. Requires scrcpy on the Mac.',
    inputSchema: {
      type: 'object',
      properties: { device: DEVICE_ARG },
      additionalProperties: false,
    },
    async run(args) {
      const ent = await entityFor(args);
      return runAction({ type: 'mirror', entityId: ent.id }, 30000);
    },
  },
  {
    name: 'quick_action',
    scope: 'device',
    description: 'Run a phone quick action: open Wireless debugging, open Developer options, turn stay-awake on or off, or reboot the phone. Rebooting requires the dangerous scope.',
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['wireless-debugging', 'developer-options', 'stay-awake-on', 'stay-awake-off', 'reboot'],
          description: 'Which quick action to run.',
        },
        device: DEVICE_ARG,
      },
      required: ['action'],
      additionalProperties: false,
    },
    async run(args) {
      const quick = args.action;
      const allowed = ['wireless-debugging', 'developer-options', 'stay-awake-on', 'stay-awake-off', 'reboot'];
      if (!allowed.includes(quick)) {
        throw new ToolInputError(`action must be one of: ${allowed.join(', ')}.`);
      }
      if (quick === 'reboot' && !hasScope('dangerous')) return scopeRefusal('dangerous');
      const ent = await entityFor(args);
      return runAction({ type: 'quick', entityId: ent.id, name: quick }, 30000);
    },
  },
  {
    name: 'open_url',
    scope: 'device',
    description: 'Open a web link or app deep link on a connected phone with Android VIEW intent. Allows http/https and app schemes such as myapp://.',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'http(s) URL or app deep link (scheme://...).' },
        device: DEVICE_ARG,
      },
      required: ['url'],
      additionalProperties: false,
    },
    async run(args) {
      const url = optionalText(args, 'url').trim();
      if (!url) throw new ToolInputError('url is required.');
      const ent = await entityFor(args);
      return runAction({ type: 'open-url', entityId: ent.id, url }, 25000);
    },
  },
  {
    name: 'launch_app',
    scope: 'device',
    description: 'Launch an installed Android app by package name (for example com.example.app) on a connected phone.',
    inputSchema: {
      type: 'object',
      properties: {
        package: { type: 'string', description: 'Android package name, for example com.example.app.' },
        device: DEVICE_ARG,
      },
      required: ['package'],
      additionalProperties: false,
    },
    async run(args) {
      const pkg = optionalText(args, 'package').trim();
      if (!pkg) throw new ToolInputError('package is required.');
      const ent = await entityFor(args);
      return runAction({ type: 'launch-app', entityId: ent.id, package: pkg }, 25000);
    },
  },
  {
    name: 'stop_app',
    scope: 'device',
    description: 'Force-stop an installed Android app by package name on a connected phone.',
    inputSchema: {
      type: 'object',
      properties: {
        package: { type: 'string', description: 'Android package name, for example com.example.app.' },
        device: DEVICE_ARG,
      },
      required: ['package'],
      additionalProperties: false,
    },
    async run(args) {
      const pkg = optionalText(args, 'package').trim();
      if (!pkg) throw new ToolInputError('package is required.');
      const ent = await entityFor(args);
      return runAction({ type: 'stop-app', entityId: ent.id, package: pkg }, 25000);
    },
  },
  {
    name: 'list_packages',
    scope: 'read',
    description: 'List third-party apps (non-system packages) installed on a connected phone.',
    inputSchema: {
      type: 'object',
      properties: { device: DEVICE_ARG },
      additionalProperties: false,
    },
    async run(args) {
      const ent = await entityFor(args);
      return runAction({ type: 'list-packages', entityId: ent.id }, 25000);
    },
  },
  {
    name: 'push_file',
    scope: 'files',
    description: 'Push a local file to the connected phone Download folder (/sdcard/Download/<basename>).',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Path to a local file. Relative paths resolve from the MCP server process working directory.' },
        device: DEVICE_ARG,
      },
      required: ['path'],
      additionalProperties: false,
    },
    async run(args) {
      const rawPath = optionalText(args, 'path').trim();
      if (!rawPath) throw new ToolInputError('path is required.');
      const ent = await entityFor(args);
      return runAction({ type: 'push-file', entityId: ent.id, path: path.resolve(rawPath) }, 100000);
    },
  },
  {
    name: 'pull_file',
    scope: 'files',
    description: 'Pull a file from the connected phone to a local destination. Remote paths must be absolute (for example /sdcard/Download/file.txt).',
    inputSchema: {
      type: 'object',
      properties: {
        remote: { type: 'string', description: 'Absolute path on the phone, for example /sdcard/Download/file.txt.' },
        local: { type: 'string', description: 'Local destination file or directory. Relative paths resolve from the MCP server process working directory.' },
        device: DEVICE_ARG,
      },
      required: ['remote', 'local'],
      additionalProperties: false,
    },
    async run(args) {
      const remote = optionalText(args, 'remote').trim();
      const local = optionalText(args, 'local').trim();
      if (!remote) throw new ToolInputError('remote is required.');
      if (!local) throw new ToolInputError('local is required.');
      const ent = await entityFor(args);
      return runAction({ type: 'pull-file', entityId: ent.id, remote, destination: path.resolve(local) }, 100000);
    },
  },
  {
    name: 'input_text',
    scope: 'dangerous',
    sensitiveArgs: ['text'],
    description: 'Type text into the focused field on the phone. Requires the dangerous scope. The text is redacted from logs.',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'Text to type (letters, numbers, spaces and basic punctuation, up to 500 characters).' },
        device: DEVICE_ARG,
      },
      required: ['text'],
      additionalProperties: false,
    },
    async run(args) {
      const text = optionalText(args, 'text');
      if (!text) throw new ToolInputError('text is required.');
      const ent = await entityFor(args);
      return runAction({ type: 'input', entityId: ent.id, mode: 'text', value: text }, 40000);
    },
  },
  {
    name: 'key_event',
    scope: 'dangerous',
    description: 'Send one hardware key event to the phone: HOME, BACK, ENTER, TAB, DEL, APP_SWITCH or POWER. Requires the dangerous scope.',
    inputSchema: {
      type: 'object',
      properties: {
        key: { type: 'string', enum: ['HOME', 'BACK', 'ENTER', 'TAB', 'DEL', 'APP_SWITCH', 'POWER'], description: 'Key event name.' },
        device: DEVICE_ARG,
      },
      required: ['key'],
      additionalProperties: false,
    },
    async run(args) {
      const key = optionalText(args, 'key').trim();
      if (!key) throw new ToolInputError('key is required.');
      const ent = await entityFor(args);
      return runAction({ type: 'input', entityId: ent.id, mode: 'keyevent', value: key }, 40000);
    },
  },
  {
    name: 'recent_errors',
    scope: 'read',
    description: 'Read the most recent error-level logcat lines from a connected phone (at most 50 lines and 8 KB). Optionally filter to one app package. This is a compact recent-errors summary, not a full log viewer.',
    inputSchema: {
      type: 'object',
      properties: {
        package: { type: 'string', description: 'Optional Android package name to focus on, for example com.example.app.' },
        lines: { type: 'integer', minimum: 1, maximum: 50, default: 50, description: 'Maximum error lines to return (1–50). Defaults to 50.' },
        device: DEVICE_ARG,
      },
      additionalProperties: false,
    },
    async run(args) {
      const pkg = optionalText(args, 'package').trim();
      const lines = optionalInt(args, 'lines', { fallback: 50, min: 1, max: 50 });
      const ent = await entityFor(args);
      const payload = { type: 'recent-errors', entityId: ent.id, lines };
      if (pkg) payload.package = pkg;
      return runAction(payload, 30000);
    },
  },
  {
    name: 'get_activity',
    scope: 'read',
    description: 'Get recent ADB Anchor activity log entries, oldest first.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 120,
          default: 20,
          description: 'Number of most recent entries to return (1–120). Defaults to 20.',
        },
      },
      additionalProperties: false,
    },
    async run(args) {
      const limit = optionalInt(args, 'limit', { fallback: 20, min: 1, max: 120 });
      const snap = await snapshot();
      const logs = (Array.isArray(snap.logs) ? snap.logs : []).slice(-limit);
      return textResult({ ok: true, count: logs.length, logs });
    },
  },
];

function toolList() {
  return TOOLS.map((t) => ({
    name: t.name,
    description: t.description,
    inputSchema: t.inputSchema,
  }));
}

const RESOURCES = [
  {
    uri: 'anchor://snapshot',
    name: 'snapshot',
    description: 'Live ADB Anchor snapshot: ADB health, devices, settings, diagnosis, logs and activity.',
    mimeType: 'application/json',
  },
  {
    uri: 'anchor://diagnosis',
    name: 'diagnosis',
    description: 'Live connection diagnosis for the helper and connected devices.',
    mimeType: 'application/json',
  },
  {
    uri: 'anchor://devices',
    name: 'devices',
    description: 'Live list of phones and emulators with ids, online state and connection info.',
    mimeType: 'application/json',
  },
];

async function readResource(uri) {
  if (!uri || typeof uri !== 'string') throw new RpcError(-32602, 'resources/read requires a uri.');
  if (!RESOURCES.some((r) => r.uri === uri)) throw new RpcError(-32602, `Unknown resource: ${uri}`);
  const snap = await snapshot();
  let data;
  if (uri === 'anchor://snapshot') data = snap;
  else if (uri === 'anchor://diagnosis') {
    data = {
      generatedAt: new Date().toISOString(),
      adb: snap.adb,
      selectedId: snap.selectedId || null,
      diagnosis: snap.diagnosis,
    };
  } else {
    data = {
      selectedId: snap.selectedId || null,
      devices: Array.isArray(snap.entities) ? snap.entities.map(compactEntity) : [],
    };
  }
  return {
    contents: [
      {
        uri,
        mimeType: 'application/json',
        text: JSON.stringify(data, null, 2),
      },
    ],
  };
}

const PROMPTS = [
  {
    name: 'fix-connection',
    description: 'Diagnose why a phone is not connecting or keeps dropping and get a step-by-step fix.',
    arguments: [
      {
        name: 'device',
        description: 'Optional device id or name to focus on.',
        required: false,
      },
    ],
  },
];

async function getPrompt(name, args = {}) {
  if (name !== 'fix-connection') throw new RpcError(-32602, `Unknown prompt: ${name}`);
  const focus = typeof args.device === 'string' ? args.device.trim() : '';
  const snap = await snapshot();
  const entities = Array.isArray(snap.entities) ? snap.entities : [];
  const selected = entities.find((e) => e.id === snap.selectedId) || null;
  const lines = [
    'Help me fix my Android ADB connection using ADB Anchor.',
    focus ? `Focus on device: ${focus}.` : (selected ? `Currently selected device: ${selected.name || selected.id} (${selected.id}).` : 'No device is currently selected.'),
    'Use the live diagnosis below together with list_devices and get_status.',
    'Explain the most likely cause in plain language, then suggest the smallest safe fix and confirm with wait_for_device.',
    'Do not restart the ADB server or reboot the phone unless the diagnosis shows it is needed.',
    '',
    'Live diagnosis:',
    JSON.stringify({
      adb: snap.adb,
      selectedId: snap.selectedId || null,
      devices: entities.map(compactEntity),
      diagnosis: snap.diagnosis,
      stats: snap.stats,
    }, null, 2),
  ];
  return {
    description: PROMPTS[0].description,
    messages: [
      {
        role: 'user',
        content: { type: 'text', text: lines.join('\n') },
      },
    ],
  };
}

let clientInfo = { name: 'unknown', version: '' };

async function auditToolCall(tool, args, result, ms) {
  try {
    await action({
      type: 'agent-audit',
      client: clientInfo.name,
      tool: tool.name,
      args: redactAgentArgs(tool.name, args),
      ok: !result?.isError,
      error: result?.isError ? String(result?.structuredContent?.error || 'Failed') : '',
      ms,
    }, { timeoutMs: 3000 });
  } catch { /* auditing is best-effort */ }
}

async function callTool(name, rawArgs) {
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool) throw new RpcError(-32602, `Unknown tool: ${name}`);
  let args = rawArgs;
  if (args === undefined || args === null) args = {};
  if (typeof args !== 'object' || Array.isArray(args)) {
    return errorResult('Tool arguments must be a JSON object.');
  }
  const started = Date.now();
  let result;
  if (!hasScope(tool.scope)) result = scopeRefusal(tool.scope);
  else {
    try {
      result = await tool.run(args);
    } catch (e) {
      result = errorResult(e?.message || 'Something went wrong.');
    }
  }
  await auditToolCall(tool, args, result, Date.now() - started);
  return result;
}

async function dispatch(method, params) {
  if (params !== undefined && params !== null && (typeof params !== 'object' || Array.isArray(params))) {
    throw new RpcError(-32602, 'Params must be an object.');
  }
  const p = params || {};
  switch (method) {
    case 'initialize': {
      if (p.clientInfo && typeof p.clientInfo === 'object') {
        const cname = typeof p.clientInfo.name === 'string' ? p.clientInfo.name.trim().slice(0, 80) : '';
        const cver = typeof p.clientInfo.version === 'string' ? p.clientInfo.version.trim().slice(0, 40) : '';
        if (cname) clientInfo = { name: cname, version: cver };
      }
      const requested = typeof p.protocolVersion === 'string' && p.protocolVersion.trim()
        ? p.protocolVersion.trim()
        : DEFAULT_PROTOCOL_VERSION;
      return {
        protocolVersion: requested,
        capabilities: {
          tools: { listChanged: false },
          resources: { subscribe: false, listChanged: false },
          prompts: { listChanged: false },
        },
        serverInfo: { name: SERVER_NAME, version: SERVER_VERSION },
        instructions: [
          'ADB Anchor controls Android devices attached to this Mac over USB and Wi-Fi.',
          'Start with get_status or list_devices. Use the device id from those results for tool calls.',
          'wait_for_device blocks until a phone appears (or disappears); keep timeoutMs modest in interactive use.',
          'install_apk with no path installs the bundled ADB Anchor companion app.',
          'Use start_recording and stop_recording to capture an MP4 to the configured shots folder.',
          'mirror opens scrcpy; quick_action opens phone settings or reboots.',
          'open_url, launch_app and stop_app control apps on the phone; list_packages shows installed third-party apps.',
          'push_file and pull_file transfer files and need the files scope; input_text and key_event need the dangerous scope.',
          'recent_errors reads a short error-level logcat summary; resources anchor://snapshot, anchor://diagnosis and anchor://devices expose live JSON and prompt fix-connection guides diagnosis.',
        ].join(' '),
      };
    }
    case 'notifications/initialized':
      return {};
    case 'ping':
      return {};
    case 'tools/list':
      return { tools: toolList() };
    case 'tools/call': {
      if (typeof p.name !== 'string' || !p.name.trim()) {
        throw new RpcError(-32602, 'tools/call requires a tool name.');
      }
      return callTool(p.name.trim(), p.arguments);
    }
    case 'resources/list':
      return { resources: RESOURCES };
    case 'resources/templates/list':
      return { resourceTemplates: [] };
    case 'resources/read':
      return readResource(p.uri);
    case 'prompts/list':
      return { prompts: PROMPTS };
    case 'prompts/get': {
      if (typeof p.name !== 'string' || !p.name.trim()) {
        throw new RpcError(-32602, 'prompts/get requires a prompt name.');
      }
      return getPrompt(p.name.trim(), p.arguments || {});
    }
    default:
      throw new RpcError(-32601, `Method not found: ${method}`);
  }
}

function rpcError(id, code, message, data) {
  const error = { code, message };
  if (data !== undefined) error.data = data;
  return { jsonrpc: '2.0', id, error };
}

function validId(id) {
  return id === null || typeof id === 'string' || typeof id === 'number';
}

async function handleMessage(msg) {
  if (!msg || typeof msg !== 'object' || Array.isArray(msg) || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
    const id = msg && typeof msg === 'object' && !Array.isArray(msg) && validId(msg.id) ? msg.id : null;
    return rpcError(id, -32600, 'Invalid Request');
  }
  const isNotification = !Object.prototype.hasOwnProperty.call(msg, 'id');
  if (!isNotification && !validId(msg.id)) {
    return rpcError(null, -32600, 'Invalid Request');
  }
  try {
    const result = await dispatch(msg.method, msg.params);
    if (isNotification) return null;
    return { jsonrpc: '2.0', id: msg.id, result };
  } catch (e) {
    if (isNotification) return null;
    if (e instanceof RpcError) return rpcError(msg.id, e.code, e.message, e.data);
    return rpcError(msg.id, -32603, e?.message || 'Internal error');
  }
}

function writeResponse(obj) {
  if (process.stdout.destroyed) return;
  try {
    process.stdout.write(JSON.stringify(obj) + '\n');
  } catch { /* client closed the pipe */ }
}

const pending = new Set();

function schedule(work) {
  const p = Promise.resolve()
    .then(work)
    .catch(() => {})
    .finally(() => pending.delete(p));
  pending.add(p);
  return p;
}

function handlePayload(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    writeResponse(rpcError(null, -32700, 'Parse error'));
    return;
  }
  if (Array.isArray(parsed)) {
    if (parsed.length === 0) {
      writeResponse(rpcError(null, -32600, 'Invalid Request'));
      return;
    }
    schedule(async () => {
      const responses = (await Promise.all(parsed.map((item) => handleMessage(item)))).filter(Boolean);
      if (responses.length === 1) writeResponse(responses[0]);
      else if (responses.length > 1) writeResponse(responses);
    });
    return;
  }
  schedule(async () => {
    const response = await handleMessage(parsed);
    if (response) writeResponse(response);
  });
}

let inputBuffer = '';

function drainInput() {
  while (true) {
    const nl = inputBuffer.indexOf('\n');
    if (nl === -1) {
      if (inputBuffer.length > MAX_LINE_BYTES) {
        inputBuffer = '';
        writeResponse(rpcError(null, -32700, 'Parse error'));
      }
      return;
    }
    let line = inputBuffer.slice(0, nl);
    inputBuffer = inputBuffer.slice(nl + 1);
    if (line.endsWith('\r')) line = line.slice(0, -1);
    if (!line.trim()) continue;
    handlePayload(line);
  }
}

process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  inputBuffer += chunk;
  drainInput();
});
process.stdin.on('end', () => {
  // One last unterminated message is still valid; most clients end with a newline.
  if (inputBuffer.trim()) {
    handlePayload(inputBuffer.trim());
    inputBuffer = '';
  }
  Promise.allSettled([...pending]).then(() => process.exit(0));
});
process.stdin.on('error', () => process.exit(0));
process.stdout.on('error', () => process.exit(0));
process.on('SIGINT', () => process.exit(0));
process.on('SIGTERM', () => process.exit(0));
