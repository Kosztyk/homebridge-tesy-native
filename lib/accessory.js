'use strict';

const { PRESETS, FEATURES } = require('./settings');
const { finiteNumber, derivedState, stateOn, stateOff } = require('./state');
const { TesyError } = require('./client');

// Homebridge stops waiting for a characteristic write after nine seconds.
const WRITE_TIMEOUT_MS = 8000;
const CONFIRM_POLLS_MS = [500, 1800, 4100, 6700];

class TesyAccessory {
  constructor(platform, accessory, metadata, options = {}) {
    this.platform = platform;
    this.accessory = accessory;
    this.options = options;
    this.id = metadata.id;
    this.name = metadata.name;
    this.record = null;
    this.lastSeen = null;
    this.failedThrough = null;
    this.write = null;
    this.queue = Promise.resolve();
    this.configure(metadata);
  }

  configure(metadata) {
    const { Service, Characteristic: C } = this.platform.api.hap;
    const a = this.accessory;
    a.displayName = this.name;
    a.getService(Service.AccessoryInformation)
      .setCharacteristic(C.Manufacturer, 'TESY')
      .setCharacteristic(C.Model, String(metadata.model || 'Cloud Convector').slice(0, 64))
      .setCharacteristic(C.SerialNumber, metadata.mac || this.id)
      .setCharacteristic(C.FirmwareRevision, String(metadata.firmware || 'Unknown').slice(0, 64));
    this.thermostat = a.getService(Service.Thermostat) || a.addService(Service.Thermostat, this.name);
    this.thermostat.setPrimaryService(true);
    this.thermostat.setCharacteristic(C.Name, this.name);
    if (!this.thermostat.testCharacteristic(C.ConfiguredName)) this.thermostat.addOptionalCharacteristic(C.ConfiguredName);
    this.thermostat.setCharacteristic(C.ConfiguredName, this.name);
    this.thermostat.getCharacteristic(C.CurrentTemperature)
      .setProps({ minValue: -40, maxValue: 100, minStep: 0.1 })
      .onGet(() => this.readCurrentTemperature());
    this.thermostat.getCharacteristic(C.TargetTemperature)
      .setProps({ minValue: 10, maxValue: 30, minStep: 1 })
      .onGet(() => this.readTargetTemperature())
      .onSet(value => this.setTemperature(value));
    this.thermostat.getCharacteristic(C.CurrentHeatingCoolingState).onGet(() => this.readCurrentMode());
    this.thermostat.getCharacteristic(C.TargetHeatingCoolingState)
      .setProps({ minValue: C.TargetHeatingCoolingState.OFF, maxValue: C.TargetHeatingCoolingState.HEAT,
        validValues: [C.TargetHeatingCoolingState.OFF, C.TargetHeatingCoolingState.HEAT] })
      .onGet(() => this.readTargetMode())
      .onSet(value => this.setPower(value));
    this.thermostat.getCharacteristic(C.TemperatureDisplayUnits)
      .onGet(() => a.context.tesyDisplayUnits ?? C.TemperatureDisplayUnits.CELSIUS)
      .onSet(value => {
        if (![C.TemperatureDisplayUnits.CELSIUS, C.TemperatureDisplayUnits.FAHRENHEIT].includes(value)) throw this.invalidValue();
        a.context.tesyDisplayUnits = value;
        this.platform.api.updatePlatformAccessories([a]);
      });
    if (!this.thermostat.testCharacteristic(C.StatusFault)) this.thermostat.addOptionalCharacteristic(C.StatusFault);
    this.thermostat.getCharacteristic(C.StatusFault).onGet(() => this.available() ? C.StatusFault.NO_FAULT : C.StatusFault.GENERAL_FAULT);

    const expose = this.options.exposePresets ?? this.platform.config.exposePresets;
    this.presets = new Map();
    for (const mode of PRESETS) {
      const subtype = `tesy:preset:${mode}`;
      let service = a.getServiceById(Service.Switch, subtype);
      if (!expose) {
        if (service) a.removeService(service);
        continue;
      }
      const name = `${this.name} ${mode[0].toUpperCase()}${mode.slice(1)}`;
      service ||= a.addService(Service.Switch, name, subtype);
      service.setCharacteristic(C.Name, name);
      if (!service.testCharacteristic(C.ConfiguredName)) service.addOptionalCharacteristic(C.ConfiguredName);
      service.setCharacteristic(C.ConfiguredName, name);
      service.getCharacteristic(C.On)
        .onGet(() => this.readPreset(mode))
        .onSet(value => this.setPreset(mode, Boolean(value)));
      this.presets.set(mode, service);
    }
    this.features = new Map();
    this.configureFeatures();
  }

  // Switches are added once MyTESY reports the setting for this heater. Cached
  // switches are kept when a later response omits it. Returns true on changes.
  configureFeatures(state = {}) {
    const { Service, Characteristic: C } = this.platform.api.hap;
    const a = this.accessory;
    let changed = false;
    for (const feature of FEATURES) {
      if (this.features.has(feature)) continue;
      const subtype = `tesy:feature:${feature.key}`;
      let service = a.getServiceById(Service.Switch, subtype);
      if (!(this.options[feature.option] ?? this.platform.config[feature.option])) {
        if (service) { a.removeService(service); changed = true; }
        continue;
      }
      const reported = stateOn(state[feature.key]) || stateOff(state[feature.key]);
      if (!service && !reported) continue;
      const name = `${this.name} ${feature.label}`;
      if (!service) { service = a.addService(Service.Switch, name, subtype); changed = true; }
      service.setCharacteristic(C.Name, name);
      if (!service.testCharacteristic(C.ConfiguredName)) service.addOptionalCharacteristic(C.ConfiguredName);
      service.setCharacteristic(C.ConfiguredName, name);
      service.getCharacteristic(C.On)
        .onGet(() => this.readFeature(feature))
        .onSet(value => this.setFeature(feature, Boolean(value)));
      this.features.set(feature, service);
    }
    return changed;
  }

  reportedModes() {
    const now = this.platform.now();
    const { offlineAfter, staleHeatingAfter } = this.platform.config;
    if (!this.record || this.failedThrough !== null || now - this.lastSeen > offlineAfter) return undefined;
    const modes = derivedState(this.record.state, now, staleHeatingAfter);
    return modes.on === undefined ? undefined : modes;
  }

  available() { return this.reportedModes() !== undefined; }

  communicationError() {
    const { HapStatusError, HAPStatus } = this.platform.api.hap;
    return new HapStatusError(HAPStatus.SERVICE_COMMUNICATION_FAILURE);
  }

  invalidValue() {
    const { HapStatusError, HAPStatus } = this.platform.api.hap;
    return new HapStatusError(HAPStatus.INVALID_VALUE_IN_REQUEST);
  }

  assertAvailable() {
    const modes = this.reportedModes();
    if (!modes) throw this.communicationError();
    return modes;
  }

  reportedState() {
    this.assertAvailable();
    return this.record.state;
  }

  update(record, receivedAt, refreshId) {
    this.record = record;
    this.lastSeen = receivedAt;
    // Only a poll started after a failed write may restore availability.
    if (this.failedThrough !== null && refreshId > this.failedThrough) this.failedThrough = null;
    const changed = this.configureFeatures(record.state);
    this.updateValues();
    const write = this.write;
    if (write?.confirm && refreshId > write.after && this.available() && write.action.matches(record.state)) {
      write.confirm();
    }
    return changed;
  }

  readCurrentTemperature() {
    const n = finiteNumber(this.reportedState().current_temp);
    if (n === undefined || n < -40 || n > 100) throw this.communicationError();
    return n;
  }

  readTargetTemperature() {
    const n = finiteNumber(this.reportedState().temp);
    if (n === undefined || n < 10 || n > 30) throw this.communicationError();
    return n;
  }

  readCurrentMode() {
    const C = this.platform.api.hap.Characteristic;
    const derived = this.assertAvailable();
    return derived.heating ? C.CurrentHeatingCoolingState.HEAT : C.CurrentHeatingCoolingState.OFF;
  }

  readTargetMode() {
    const C = this.platform.api.hap.Characteristic;
    const derived = this.assertAvailable();
    return derived.on ? C.TargetHeatingCoolingState.HEAT : C.TargetHeatingCoolingState.OFF;
  }

  readPreset(mode) { return this.reportedState().mode === mode; }

  setTemperature(value) {
    const n = finiteNumber(value);
    if (n === undefined || n < 10 || n > 30) return Promise.reject(this.invalidValue());
    const temp = Math.round(n);
    return this.mutate(() => ({
      command: 'setTemp', payload: { temp }, description: `Set temperature to ${temp} °C`,
      matches: state => finiteNumber(state.temp) === temp,
    }));
  }

  setPower(value) {
    const C = this.platform.api.hap.Characteristic;
    if (![C.TargetHeatingCoolingState.OFF, C.TargetHeatingCoolingState.HEAT].includes(value)) return Promise.reject(this.invalidValue());
    const on = value === C.TargetHeatingCoolingState.HEAT;
    return this.mutate(() => ({
      command: 'onOff', payload: { status: on ? 'on' : 'off' }, description: on ? 'Turned on' : 'Turned off',
      // Powering on need not start the element. Off must never contradict active heating.
      matches: state => on ? stateOn(state.status)
        : stateOff(state.status) && (!Object.hasOwn(state, 'heating') || stateOff(state.heating)),
    }));
  }

  setPreset(mode, on) {
    if (!PRESETS.includes(mode)) return Promise.reject(this.invalidValue());
    return this.mutate(() => {
      if (!on && this.reportedState().mode !== mode) return null;
      const name = on ? mode : 'heating';
      return {
        command: 'setMode', payload: { name }, description: `Selected ${on ? mode : 'manual heating'} mode`,
        matches: state => state.mode === name,
      };
    });
  }

  readFeature({ key }) {
    const value = this.reportedState()[key];
    if (stateOn(value)) return true;
    if (stateOff(value)) return false;
    throw this.communicationError();
  }

  setFeature({ key, command, label }, on) {
    return this.mutate(() => {
      // The setting may disappear from MyTESY while this write is queued.
      this.readFeature({ key });
      return {
        command, payload: { status: on ? 'on' : 'off' }, description: `${label} turned ${on ? 'on' : 'off'}`,
        matches: state => on ? stateOn(state[key]) : stateOff(state[key]),
      };
    });
  }

  mutate(build) {
    const deadline = this.platform.now() + WRITE_TIMEOUT_MS;
    const task = this.queue.then(async () => {
      const remaining = deadline - this.platform.now();
      if (this.platform.stopped || remaining <= 0) throw this.communicationError();
      this.assertAvailable();
      const action = build();
      if (!action) { this.updateValues(); return; }
      await this.sendAndConfirm(action, remaining);
    });
    this.queue = task.catch(() => {});
    return task;
  }

  cancelWrite() { this.write?.controller.abort(); }

  async sendAndConfirm(action, remaining) {
    const controller = new AbortController();
    const { signal } = controller;
    const cancelled = new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(this.communicationError()), { once: true });
    });
    const write = { controller, action };
    this.write = write;
    const timeout = setTimeout(() => controller.abort(), remaining);
    const polls = [];
    try {
      // Use the latest device token only when this write reaches the front of the queue.
      const sent = this.platform.client.sendCommand(this.record.device, action.command, action.payload, signal);
      await Promise.race([sent, cancelled]);
      signal.throwIfAborted();
      // A QoS 0 publish only means "sent". Keep serving observed values until
      // a subsequent MyTESY request for this device confirms the change.
      write.after = this.platform.refreshId;
      const confirmed = new Promise(resolve => { write.confirm = resolve; });
      for (const delay of CONFIRM_POLLS_MS) {
        polls.push(setTimeout(() => { void this.platform.refresh(); }, delay));
      }
      await Promise.race([confirmed, cancelled]);
      this.platform.log.info(`[${this.name}] ${action.description}.`);
    } catch (error) {
      if (!this.platform.stopped) {
        if (write.confirm || signal.aborted) {
          this.failedThrough = this.platform.refreshId;
          this.updateValues();
          this.platform.log.warn(`[${this.name}] MyTESY did not confirm ${action.command}. Reporting No Response until the next successful refresh.`);
        } else {
          this.platform.log.warn(`[${this.name}] Command failed: ${error instanceof TesyError ? error.message : 'TESY command could not be sent.'}`);
        }
      }
      throw this.communicationError();
    } finally {
      clearTimeout(timeout);
      for (const timer of polls) clearTimeout(timer);
      this.write = null;
    }
  }

  updateValues() {
    const C = this.platform.api.hap.Characteristic;
    const readings = [
      [C.CurrentTemperature, () => this.readCurrentTemperature()],
      [C.TargetTemperature, () => this.readTargetTemperature()],
      [C.CurrentHeatingCoolingState, () => this.readCurrentMode()],
      [C.TargetHeatingCoolingState, () => this.readTargetMode()],
    ];
    for (const [type, read] of readings) {
      try { this.thermostat.updateCharacteristic(type, read()); }
      catch { this.thermostat.updateCharacteristic(type, this.communicationError()); }
    }
    this.thermostat.updateCharacteristic(C.StatusFault, this.available() ? C.StatusFault.NO_FAULT : C.StatusFault.GENERAL_FAULT);
    for (const [mode, service] of this.presets) {
      try { service.updateCharacteristic(C.On, this.readPreset(mode)); }
      catch { service.updateCharacteristic(C.On, this.communicationError()); }
    }
    for (const [feature, service] of this.features) {
      try { service.updateCharacteristic(C.On, this.readFeature(feature)); }
      catch { service.updateCharacteristic(C.On, this.communicationError()); }
    }
  }
}

module.exports = { TesyAccessory, WRITE_TIMEOUT_MS };
