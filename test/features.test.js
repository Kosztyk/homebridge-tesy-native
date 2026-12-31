'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { TesyPlatform } = require('../lib/platform');
const { TesyClient } = require('../lib/client');
const { FEATURES } = require('../lib/settings');
const { schema } = require('../config.schema.json');
const { fixture, apiAndLog, ID, MAC, snapshot } = require('./helpers');

const ALL = { uv: 'off', openedWindow: 'off', antiFrost: 'on', lockedDevice: 'off' };
const SHOW = Object.fromEntries(FEATURES.map(({ option }) => [option, true]));
const keys = controller => [...controller.features.keys()].map(f => f.key);
const switchFor = (controller, key) => [...controller.features].find(([f]) => f.key === key)?.[1];

test('each setting sends its own command and waits for MyTESY to confirm it', async t => {
  const { platform, controller, client, C } = await fixture(t, SHOW, ALL);
  assert.equal(switchFor(controller, 'antiFrost').getCharacteristic(C.On).value, true);
  for (const { key, command } of FEATURES) {
    for (const status of ALL[key] === 'on' ? ['off', 'on'] : ['on', 'off']) {
      const request = switchFor(controller, key).getCharacteristic(C.On).handleSetRequest(status === 'on');
      await new Promise(resolve => setImmediate(resolve));
      const sent = client.commands.at(-1);
      assert.deepEqual([sent.command, sent.payload], [command, { status }]);
      assert.equal(controller.write !== null, true, 'still pending until reported');
      client.snapshot[MAC].state[key] = status;
      await platform.refresh();
      await request;
      assert.equal(switchFor(controller, key).getCharacteristic(C.On).value, status === 'on');
    }
  }
  assert.equal(controller.readTargetMode(), 1, 'heater power is unchanged');
});

test('all four switches are hidden by default, even when MyTESY reports them', async t => {
  const { controller, api } = await fixture(t, {}, ALL);
  assert.equal(controller.features.size, 0);
  for (const { key, option } of FEATURES) {
    assert.equal(api.registrations[0].getServiceById(api.hap.Service.Switch, `tesy:feature:${key}`), undefined);
    assert.equal(schema.properties[option].default, false);
    assert.equal(Object.hasOwn(schema.properties.devices.items.properties[option], 'default'), false);
  }
});

test('each option shows only its own switch, and only for a reported setting', async t => {
  for (const { key, option } of FEATURES) {
    assert.deepEqual(keys((await fixture(t, { [option]: true }, ALL)).controller), [key]);
  }
  assert.equal((await fixture(t, SHOW)).controller.features.size, 0);
  assert.deepEqual(keys((await fixture(t, SHOW, { antiFrost: 0, uv: null })).controller), ['antiFrost']);
});

test('device overrides take priority in both directions', async t => {
  for (const { key, option } of FEATURES) {
    const shown = await fixture(t, { devices: [{ mac: MAC, [option]: true }] }, ALL);
    assert.deepEqual(keys(shown.controller), [key]);
    const hidden = await fixture(t, { ...SHOW, devices: [{ mac: MAC, [option]: false }] }, ALL);
    assert.deepEqual(keys(hidden.controller), FEATURES.map(f => f.key).filter(k => k !== key));
  }
});

test('late settings are saved, and cached switches are restored or removed', async t => {
  const { platform, client, api, controller } = await fixture(t, SHOW);
  Object.assign(client.snapshot[MAC].state, ALL);
  await platform.refresh();
  assert.equal(controller.features.size, 4);
  assert.equal(api.updates.length, 1);
  await platform.refresh();
  assert.equal(api.updates.length, 1, 'no repeated cache writes');
  delete client.snapshot[MAC].state.uv;
  await platform.refresh();
  assert.throws(() => controller.readFeature({ key: 'uv' }));
  assert.equal(controller.readTargetTemperature(), 22);

  const second = apiAndLog();
  const p2 = new TesyPlatform(second.log, { username: 'a', password: 'b', userId: '1', ...SHOW, exposeChildLock: false }, second.api, { client, now: platform.now });
  t.after(() => p2.stop());
  p2.configureAccessory(api.registrations[0]);
  assert.equal(p2.controllers.get(ID).features.size, 3);
  assert.equal(api.registrations[0].getServiceById(api.hap.Service.Switch, 'tesy:feature:lockedDevice'), undefined);
});

test('a missing or invalid setting rejects writes immediately and keeps the thermostat available', async t => {
  for (const feature of FEATURES) {
    for (const value of [undefined, null, '', 'unknown']) {
      const { platform, controller, client, api, C } = await fixture(t, SHOW, ALL);
      if (value === undefined) delete client.snapshot[MAC].state[feature.key];
      else client.snapshot[MAC].state[feature.key] = value;
      await platform.refresh();
      const gets = client.gets;
      const on = switchFor(controller, feature.key).getCharacteristic(C.On);
      const failure = api.hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE;
      await assert.rejects(on.handleGetRequest(), status => status === failure);
      for (const target of [true, false]) {
        await assert.rejects(on.handleSetRequest(target), status => status === failure);
      }
      assert.equal(client.commands.length, 0);
      assert.equal(client.gets, gets, 'rejected without waiting for confirmation polls');
      assert.equal(controller.available(), true);
      assert.equal(controller.readTargetTemperature(), 22);
      assert.equal(controller.thermostat.getCharacteristic(C.StatusFault).value, C.StatusFault.NO_FAULT);
    }
  }
});

test('a setting that disappears while its write is queued sends no command', async t => {
  for (const feature of FEATURES) {
    for (const value of [undefined, 'unknown']) {
      const { platform, controller, client, api, C } = await fixture(t, SHOW, ALL);
      const first = controller.setTemperature(24);
      const queued = switchFor(controller, feature.key).getCharacteristic(C.On).handleSetRequest(false);
      const rejected = assert.rejects(queued, status => status === api.hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE);
      await new Promise(resolve => setImmediate(resolve));
      assert.deepEqual(client.commands.map(c => c.command), ['setTemp'], 'the switch write is still queued');
      const { state } = client.snapshot[MAC];
      state.temp = 24;
      if (value === undefined) delete state[feature.key]; else state[feature.key] = value;
      await platform.refresh();
      await first;
      await rejected;
      assert.deepEqual(client.commands.map(c => c.command), ['setTemp']);
      assert.equal(controller.available(), true);
      assert.equal(controller.readTargetTemperature(), 24);
      // The switch works again once MyTESY reports the setting.
      state[feature.key] = 'on';
      await platform.refresh();
      assert.equal(controller.readFeature(feature), true);
    }
  }
});

test('invalid setting values never reach MQTT', async () => {
  const client = new TesyClient({ requestTimeout: 100 }, { connect: () => assert.fail('must not connect') });
  for (const { command } of FEATURES) await assert.rejects(client.sendCommand(snapshot()[MAC], command, { status: 'maybe' }), e => e.code === 'COMMAND');
  client.close();
});
