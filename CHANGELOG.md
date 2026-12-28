# Changelog

## 1.0.2 — 2026-12-28

- Add Node.js 26 support and keep the existing Node.js 22 and 24 ranges.
- Parse the package metadata, settings schema and example as JSON during packaging. The check now verifies that the example uses the correct platform alias.
- Update the locked WebSocket dependency to `ws` 8.23.4 and the development version of Homebridge to 2.6.0.
- Test Node.js 26 with Homebridge 2.6.0 in CI. Existing device settings and heater controls are unchanged.

## 1.0.1 — 2026-10-22

- Use a standard required array for MyTESY username, password and user ID in the configuration schema.

## 1.0.0 — 2026-10-22

- Initial MyTESY cloud convector support based on the supplied Home Assistant integration.
- Native HomeKit thermostats with Heat/Off and 10–30 °C integer targets.
- Optional Comfort/Eco/Sleep switches, including return to manual mode.
- Shared HTTPS discovery/status requests and secure MQTT-over-WebSocket commands.
- Stable accessory cache IDs and per-device names, exclusions and preset visibility.
- Idle-safe availability, stale active-heating handling, bounded optimistic updates, command ordering and recovery after cloud failures.
- Credentials and device tokens excluded from accessory cache metadata and normal/debug output.
- Homebridge UI schema, source, lockfile, tests and packaging support.
