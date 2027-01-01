# TESY Native 1.0.4 validation

The source for this release comes from [merge 27333a7](https://github.com/Kosztyk/homebridge-tesy-native/commit/27333a7ecbacf2bb7fc6df00f9c16ca9a1f6e066). All five jobs passed on the [pull request](https://github.com/Kosztyk/homebridge-tesy-native/actions/runs/52997553812) and on the [merged branch](https://github.com/Kosztyk/homebridge-tesy-native/actions/runs/53004965388).

The suite covers hidden defaults, explicit opt-in, per-device overrides, missing and invalid settings, queued writes and recovery. The tests use simulated MyTESY responses and a local WebSocket broker. The contributor reported separate testing on a CN06AS in [PR #1](https://github.com/Kosztyk/homebridge-tesy-native/pull/1).

# TESY Native 1.0.3 validation

Tested on 29 December 2026 for [Homebridge review #1295](https://github.com/homebridge/plugins/issues/1295#issuecomment-8180128651). The test environment used real Homebridge characteristics, simulated MyTESY data and a local WebSocket broker. No physical heaters or live MyTESY accounts were used.

## Reproduction on 1.0.2

All 14 files in the npm package matched the GitHub source. A heater that last reported active heating 601 seconds earlier returned Off with no fault. Unconfirmed power, temperature and preset writes returned success and reverted silently after the grace period.

## Compatibility

| Node.js | Homebridge 1.11.1 | Homebridge 2.6.0 |
| --- | --- | --- |
| 22.24.0 | 42 passed | 42 passed |
| 24.24.0 | 42 passed | 42 passed |
| 26.15.1 | Outside the supported Node.js range for Homebridge 1.11.1 | 42 passed |

The suite ran in the America/Los_Angeles timezone to catch accidental use of the host timezone when parsing MyTESY timestamps.

## HomeKit behaviour

- Active heating with an expired, missing or invalid timestamp returns a HomeKit communication error for the thermostat and its preset switches. The thermostat sets its general fault flag. A usable report clears the fault. Idle and powered-off devices stay available when only their timestamps are old.
- Power, temperature and preset writes require a matching cloud report from a request started after publishing. A matching report from a poll already in progress cannot confirm the write. Off also requires that the element is no longer reported as heating.
- Missing confirmation rejects the write with a HomeKit communication error. A late response from a poll that started before the timeout cannot clear the fault. The next valid poll started after the failure restores the reported state.
- The tests cover interrupted writes, shutdown, queued changes, token refresh, invalid power and heating flags, preset selection and recovery. The MQTT wire test checks the command topic, payload and QoS.

## Additional checks

On Node.js 26.15.1 with Homebridge 2.6.0, a separate real-time simulation of two heaters confirmed a setpoint change after 1.835 seconds and rejected the other heater's unconfirmed Off command after 8.003 seconds. A slow MQTT connection completed after the write deadline without publishing the expired command. These are local simulation timings.

The metadata check and npm packaging dry run passed. The locked dependency audit reported zero vulnerabilities.
