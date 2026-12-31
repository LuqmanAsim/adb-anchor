// Automation rules: small if-this-then-that recipes that run when the phone or network changes.
// Kept dependency-free so both the server and the web UI can describe the same presets.

export const RULE_TRIGGERS = Object.freeze([
  'usb-connected',
  'device-dropped',
  'device-healed',
  'network-changed',
]);

export const RULE_ACTIONS = Object.freeze([
  'wireless-on',
  'reconnect',
  'notify',
  'ring-phone',
  'screenshot',
]);

export const RULE_PRESETS = Object.freeze([
  Object.freeze({
    id: 'usb-wireless',
    name: 'USB plugged → turn on wireless',
    when: 'usb-connected',
    then: Object.freeze(['wireless-on']),
    enabled: false,
  }),
  Object.freeze({
    id: 'drop-ring',
    name: 'Phone dropped → ring phone + notify',
    when: 'device-dropped',
    then: Object.freeze(['ring-phone', 'notify']),
    enabled: true,
  }),
  Object.freeze({
    id: 'net-reconnect',
    name: 'Network changed → reconnect',
    when: 'network-changed',
    then: Object.freeze(['reconnect']),
    enabled: true,
  }),
]);

const PRESET_IDS = new Set(RULE_PRESETS.map((p) => p.id));
const RULES_MAX = 50;

function cleanName(raw, fallback) {
  const text = typeof raw === 'string' ? raw.trim().replace(/\s+/g, ' ') : '';
  return (text || fallback).slice(0, 120);
}

/** Validate saved rules and seed any missing presets, keeping the user's custom toggles. */
export function normalizeRules(raw) {
  const out = [];
  const seen = new Set();
  for (const item of Array.isArray(raw) ? raw : []) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const id = typeof item.id === 'string' ? item.id.trim() : '';
    if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(id) || seen.has(id)) continue;
    if (!RULE_TRIGGERS.includes(item.when)) continue;
    const then = [];
    for (const a of Array.isArray(item.then) ? item.then : []) {
      if (typeof a === 'string' && RULE_ACTIONS.includes(a) && !then.includes(a)) then.push(a);
    }
    if (!then.length) continue;
    seen.add(id);
    const preset = PRESET_IDS.has(id) ? RULE_PRESETS.find((p) => p.id === id) : null;
    out.push({
      id,
      name: preset ? preset.name : cleanName(item.name, id),
      when: item.when,
      then,
      enabled: item.enabled === true,
      builtIn: item.builtIn === true || PRESET_IDS.has(id),
    });
    if (out.length >= RULES_MAX) break;
  }
  for (const preset of RULE_PRESETS) {
    if (seen.has(preset.id) || out.length >= RULES_MAX) continue;
    out.push({
      id: preset.id,
      name: preset.name,
      when: preset.when,
      then: [...preset.then],
      enabled: preset.enabled,
      builtIn: true,
    });
  }
  return out;
}

/**
 * Runs matching rules for one event. Guards:
 * - an eventId can only be handled once (fire-once), and
 * - firing another trigger while a rule is running is ignored (no loops),
 * - one failing action never stops the rest of the rule or other rules.
 */
export function createRuleEngine({ execute, maxSeenEvents = 200 } = {}) {
  if (typeof execute !== 'function') throw new TypeError('Rule engine needs an execute(action, context) function');
  const seenEvents = new Set();
  let running = 0;

  function rememberEvent(eventId) {
    seenEvents.add(eventId);
    if (seenEvents.size > maxSeenEvents) {
      const oldest = seenEvents.values().next().value;
      seenEvents.delete(oldest);
    }
  }

  return {
    async fire(rules, trigger, context = {}) {
      const eventId = typeof context.eventId === 'string' && context.eventId ? context.eventId : '';
      if (eventId) {
        if (seenEvents.has(eventId)) return { fired: [], skipped: 'duplicate' };
        rememberEvent(eventId);
      }
      if (running > 0) return { fired: [], skipped: 'reentrant' };
      running++;
      const fired = [];
      try {
        for (const rule of Array.isArray(rules) ? rules : []) {
          if (!rule || rule.enabled !== true || rule.when !== trigger) continue;
          const actions = (Array.isArray(rule.then) ? rule.then : []).filter((a) => RULE_ACTIONS.includes(a));
          if (!actions.length) continue;
          const results = [];
          for (const action of actions) {
            try {
              const res = await execute(action, { ...context, trigger, rule });
              results.push({ action, ok: res?.ok !== false, result: res });
            } catch (e) {
              results.push({ action, ok: false, error: e?.message || String(e) });
            }
          }
          fired.push({ id: rule.id, name: rule.name, actions: results });
        }
        return { fired };
      } finally {
        running--;
      }
    },
  };
}
