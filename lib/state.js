'use strict';

const { normaliseMac } = require('./settings');

function stateOn(value) {
  return value === true || value === 1 || (typeof value === 'string' && ['on', '1', 'true'].includes(value.toLowerCase().trim()));
}

function stateOff(value) {
  return value === false || value === 0 || (typeof value === 'string' && ['off', '0', 'false'].includes(value.toLowerCase().trim()));
}

function finiteNumber(value) {
  if (value === null || value === undefined || typeof value === 'boolean' || String(value).trim() === '') return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

function timestamp(value) {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  let text = value.trim();
  // The HA helper treats dates without an explicit offset as UTC.
  if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/.test(text)) {
    text = text.replace(' ', 'T') + 'Z';
  }
  const n = Date.parse(text);
  return Number.isFinite(n) ? n : undefined;
}

function derivedState(state, now, staleAfter) {
  const updated = timestamp(state.updated_at);
  const heating = stateOn(state.heating);
  if (heating && (updated === undefined || now - updated > staleAfter)) {
    return { on: undefined, heating: undefined, staleHeating: true };
  }
  // Some convectors omit the activity flag. An explicit but unrecognised
  // reading must never be treated as an affirmative report of Off.
  const powered = stateOn(state.status);
  if ((!powered && !stateOff(state.status)) ||
      (Object.hasOwn(state, 'heating') && !heating && !stateOff(state.heating))) {
    return { on: undefined, heating: undefined, staleHeating: false };
  }
  return { on: powered || heating, heating, staleHeating: false };
}

function normaliseDevices(raw) {
  const devices = new Map();
  for (const [key, value] of Object.entries(raw)) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
    const state = value.state;
    if (!state || typeof state !== 'object' || Array.isArray(state)) continue;
    const mac = String(value.mac || state.mac || key).trim();
    const id = normaliseMac(mac);
    if (!id) continue;
    // The supplied integration's commands are for new MyTESY convectors.
    // Boilers and legacy power_status devices use a different protocol.
    if (!Object.hasOwn(state, 'status') || !Object.hasOwn(state, 'temp') || !Object.hasOwn(state, 'current_temp')) continue;
    const kind = String(value.type ?? value.device_type ?? '').toLowerCase();
    if (kind.includes('boiler') || kind.includes('water')) continue;
    devices.set(id, {
      id, mac, device: { ...value, mac }, state: { ...state },
      name: typeof value.deviceName === 'string' && value.deviceName.trim()
        ? value.deviceName.trim() : `Tesy Convector ${id.slice(-6)}`,
    });
  }
  return devices;
}

module.exports = { stateOn, stateOff, finiteNumber, timestamp, derivedState, normaliseDevices };
