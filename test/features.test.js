'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { TesyPlatform } = require('../lib/platform');
const { TesyClient } = require('../lib/client');
const { FEATURES } = require('../lib/settings');
const { fixture, apiAndLog, ID, MAC, snapshot } = require('./helpers');

const ALL = { uv: 'off', openedWindow: 'off', antiFrost: 'on', lockedDevice: 'off' };
const switchFor = (controller, key) => [...controller.features].find(([f]) => f.key === key)?.[1];

test('each setting sends its own command and waits for MyTESY to confirm it', async t => {
  const { platform, controller, client, C } = await fixture(t, {}, ALL);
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

test('only reported settings get a switch and options hide them', async t => {
  assert.equal((await fixture(t)).controller.features.size, 0);
  const some = await fixture(t, {}, { antiFrost: 0, uv: null });
  assert.deepEqual([...some.controller.features.keys()].map(f => f.key), ['antiFrost']);
  const hidden = await fixture(t, { exposeAirSafe: false, devices: [{ mac: MAC, exposeChildLock: false }] }, ALL);
  assert.deepEqual([...hidden.controller.features.keys()].map(f => f.key), ['openedWindow', 'antiFrost']);
  const shown = await fixture(t, { exposeAirSafe: false, devices: [{ mac: MAC, exposeAirSafe: true }] }, ALL);
  assert.equal(shown.controller.features.size, 4);
});

test('late settings are saved, and cached switches are restored or removed', async t => {
  const { platform, client, api, controller, C } = await fixture(t);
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
  const p2 = new TesyPlatform(second.log, { username: 'a', password: 'b', userId: '1', exposeChildLock: false }, second.api, { client, now: platform.now });
  t.after(() => p2.stop());
  p2.configureAccessory(api.registrations[0]);
  assert.equal(p2.controllers.get(ID).features.size, 3);
  assert.equal(api.registrations[0].getServiceById(api.hap.Service.Switch, 'tesy:feature:lockedDevice'), undefined);
});

test('invalid setting values never reach MQTT', async () => {
  const client = new TesyClient({ requestTimeout: 100 }, { connect: () => assert.fail('must not connect') });
  for (const { command } of FEATURES) await assert.rejects(client.sendCommand(snapshot()[MAC], command, { status: 'maybe' }), e => e.code === 'COMMAND');
  client.close();
});
