'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { WRITE_TIMEOUT_MS } = require('../lib/accessory');
const { fixture, MAC } = require('./helpers');

const settle = () => new Promise(resolve => setImmediate(resolve));

async function assertNoResponse({ api, controller, C }) {
  const failure = api.hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE;
  const thermostat = controller.thermostat;
  assert.equal(controller.available(), false);
  assert.equal(await thermostat.getCharacteristic(C.StatusFault).handleGetRequest(), C.StatusFault.GENERAL_FAULT);
  for (const type of [C.CurrentHeatingCoolingState, C.TargetHeatingCoolingState, C.CurrentTemperature, C.TargetTemperature]) {
    await assert.rejects(thermostat.getCharacteristic(type).handleGetRequest(), code => code === failure);
  }
  for (const preset of controller.presets.values()) {
    await assert.rejects(preset.getCharacteristic(C.On).handleGetRequest(), code => code === failure);
  }
}

test('active heating expires even between polls, blocks writes and recovers from a fresh report', async t => {
  const context = await fixture(t, { staleHeatingAfter: 60 }, { heating: 'on' });
  const { platform, api, C, controller, client, clock } = context;
  const current = controller.thermostat.getCharacteristic(C.CurrentHeatingCoolingState);
  clock.value += 60000;
  assert.equal(await current.handleGetRequest(), C.CurrentHeatingCoolingState.HEAT);
  clock.value++;
  await assertNoResponse(context);
  await platform.refresh();
  assert.equal(current.statusCode, api.hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE);
  assert.equal(current.value, C.CurrentHeatingCoolingState.HEAT, 'no invented Off event');
  await assert.rejects(controller.setPower(C.TargetHeatingCoolingState.OFF),
    e => e.hapStatus === api.hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE);
  assert.equal(client.commands.length, 0);
  client.snapshot[MAC].state.updated_at = new Date(clock.value).toISOString();
  await platform.refresh();
  assert.equal(await current.handleGetRequest(), C.CurrentHeatingCoolingState.HEAT);
  assert.equal(await controller.thermostat.getCharacteristic(C.StatusFault).handleGetRequest(), C.StatusFault.NO_FAULT);
});

test('missing or malformed active timestamps fail closed and idle reports restore availability', async t => {
  const context = await fixture(t, {}, { heating: true, updated_at: undefined });
  await assertNoResponse(context);
  const { client, platform, controller, C } = context;
  client.snapshot[MAC].state.updated_at = 'unknown';
  await platform.refresh();
  await assertNoResponse(context);
  Object.assign(client.snapshot[MAC].state, { status: 'off', heating: false });
  await platform.refresh();
  assert.equal(controller.readCurrentMode(), C.CurrentHeatingCoolingState.OFF);
  assert.equal(controller.readTargetMode(), C.TargetHeatingCoolingState.OFF);
});

for (const [label, field, requested] of [
  ['power', 'TargetHeatingCoolingState', 0],
  ['temperature', 'TargetTemperature', 26],
  ['preset', 'On', true],
]) {
  test(`unconfirmed ${label} rejects the HomeKit write and reports No Response until recovery`, async t => {
    const context = await fixture(t, {}, { heating: 'on' });
    const { api, controller, platform, C, entries, client } = context;
    const service = field === 'On' ? controller.presets.get('eco') : controller.thermostat;
    const characteristic = service.getCharacteristic(C[field]);
    const before = await characteristic.handleGetRequest();
    assert.notEqual(before, requested);
    t.mock.timers.enable({ apis: ['setTimeout'] });
    let finished = false;
    const request = characteristic.handleSetRequest(requested).finally(() => { finished = true; });
    const rejected = assert.rejects(request, code => code === api.hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE);
    await settle();
    await platform.refresh();
    assert.equal(finished, false);
    assert.equal(await characteristic.handleGetRequest(), before);
    assert.equal(controller.readCurrentMode(), C.CurrentHeatingCoolingState.HEAT);
    assert.equal(client.commands.length, 1);
    assert.ok(WRITE_TIMEOUT_MS < 9000);
    t.mock.timers.tick(WRITE_TIMEOUT_MS);
    await rejected;
    assert.equal(characteristic.statusCode, api.hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE);
    assert.equal(characteristic.value, before);
    await assertNoResponse(context);
    assert.ok(entries.some(([level, s]) => level === 'warn' && s.includes('did not confirm')));
    assert.equal(entries.some(([level, s]) => level === 'info' && /Turned off|Set temperature|Selected eco/.test(s)), false);
    client.error = Error('offline');
    await platform.refresh();
    await assertNoResponse(context);
    delete client.error;
    await platform.refresh();
    assert.equal(await characteristic.handleGetRequest(), before);
    assert.equal(client.commands.length, 1, 'never replay a failed command');
  });
}

test('a pre-publish poll cannot confirm a matching command', async t => {
  const { platform, client, controller } = await fixture(t);
  const original = client.getDevices;
  let release;
  client.getDevices = () => new Promise(resolve => { release = resolve; });
  const earlier = platform.refresh();
  let finished = false;
  const write = controller.setTemperature(24).then(() => { finished = true; });
  await settle();
  client.snapshot[MAC].state.temp = 24;
  release(structuredClone(client.snapshot));
  await earlier;
  await settle();
  assert.equal(finished, false);
  client.getDevices = original;
  await platform.refresh();
  await write;
  assert.equal(finished, true);
});

test('Off cannot be confirmed by unknown flags or by an element still reporting Heat', async t => {
  const context = await fixture(t, {}, { heating: 'on' });
  const { controller, platform, C, client } = context;
  let finished = false;
  const write = controller.setPower(C.TargetHeatingCoolingState.OFF).then(() => { finished = true; });
  await settle();
  for (const [status, heating] of [['off', 'on'], ['off', 'unknown'], ['unknown', 'off']]) {
    Object.assign(client.snapshot[MAC].state, { status, heating });
    await platform.refresh();
    await settle();
    assert.equal(finished, false);
    if (heating === 'on') assert.equal(controller.readCurrentMode(), C.CurrentHeatingCoolingState.HEAT);
    else await assertNoResponse(context);
  }
  client.snapshot[MAC].state.status = false;
  await platform.refresh();
  await write;
  assert.equal(controller.readTargetMode(), C.TargetHeatingCoolingState.OFF);
});

test('a hung poll cannot delay the error, clear it on late completion, or replay a queued write', async t => {
  const context = await fixture(t);
  const { controller, client, platform, api, clock } = context;
  const original = client.getDevices;
  let release;
  client.getDevices = () => new Promise(resolve => { release = resolve; });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const failed = e => e.hapStatus === api.hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE;
  const first = assert.rejects(controller.setTemperature(23), failed);
  const second = assert.rejects(controller.setTemperature(24), failed);
  await settle();
  const poll = platform.refresh();
  clock.value += WRITE_TIMEOUT_MS;
  t.mock.timers.tick(WRITE_TIMEOUT_MS);
  await Promise.all([first, second]);
  client.snapshot[MAC].state.temp = 23;
  release(structuredClone(client.snapshot));
  await poll;
  await assertNoResponse(context);
  client.getDevices = original;
  await platform.refresh();
  assert.equal(controller.readTargetTemperature(), 23);
  assert.equal(client.commands.length, 1);
});

test('shutdown cancels confirmation and queued writes and clears their timers', async t => {
  const { controller, platform, client, api } = await fixture(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const failed = e => e.hapStatus === api.hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE;
  const first = assert.rejects(controller.setTemperature(25), failed);
  const second = assert.rejects(controller.setPreset('eco', true), failed);
  await settle();
  platform.stop();
  await Promise.all([first, second]);
  assert.equal(controller.write, null);
  t.mock.timers.tick(30000);
  assert.equal(client.commands.length, 1);
  assert.equal(client.gets, 1);
});
