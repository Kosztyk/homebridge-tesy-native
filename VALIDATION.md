# TESY Native 1.0.2 validation

Local tests completed on 28 December 2026 for the source archive. Homebridge certification is tracked separately in [issue #1295](https://github.com/homebridge/plugins/issues/1295).

## Compatibility

| Node.js | Homebridge 1.11.1 | Homebridge 2.6.0 |
| --- | --- | --- |
| 22.24.0 | 32 passed | 32 passed |
| 24.24.0 | 32 passed | 32 passed |
| 26.15.1 | Outside the supported Node.js range for Homebridge 1.11.1 | 32 passed |

The suite exercises thermostat and preset behavior, idle and stale states, queued writes, cloud recovery, accessory restoration, configuration and packaging. It uses real Homebridge accessory classes and a local WebSocket broker for MQTT commands.

## Package checks

- The metadata check and npm packaging dry run passed on all three Node.js versions.
- All 14 files in the installed package matched the source files. The entry point, runtime modules and settings schema matched version 1.0.1 on npm.
- A syntax tree scan of all seven packaged JavaScript files counted 16 literal module imports and zero dynamic `require()` calls. The developer test harness stays outside the npm package.
- The settings schema and sample configuration passed JSON Schema validation.
- The source checkout and a fresh production installation both returned zero findings from `npm audit`. The lockfile uses MQTT.js 5.16.1 and the fresh installation resolved MQTT.js 5.18.1. Both used ws 8.23.4.
- The fresh installation passed the 32 tests on Node.js 26.15.1 with Homebridge 2.6.0.

## Homebridge startup

Homebridge 2.6.0 passed 12 checks across Node.js 22, 24 and 26. Each version started without a configured platform, discovered a simulated convector, restored its cached accessory after a restart and stayed running during a simulated cloud outage. Each process shut down cleanly.

The startup checks used a simulated loopback interface and MyTESY responses. No live credentials or physical heaters were used.
