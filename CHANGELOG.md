# Changelog

## 1.0.4 — 2026-12-31

- Add AirSafe, Open Window detection, Anti-Frost and Child Lock switches for heaters that report those settings. All four are hidden by default. Enable them for the whole plugin or individually for each heater.
- Wait for MyTESY to confirm switch changes. If a setting disappears or becomes invalid, its switch reports **No Response** and the thermostat stays available. The plugin checks queued writes again before sending them.
- Add regression tests for missing settings, queued writes, switch visibility and device overrides.

Thanks to [@mpopof](https://github.com/mpopof) for [PR #1](https://github.com/Kosztyk/homebridge-tesy-native/pull/1) and for testing all four switches on a CN06AS.

## 1.0.3 — 2026-12-29

- Report No Response and a thermostat fault when an active heating report has an expired, missing or invalid timestamp. Keep idle and Off devices available when only their timestamps are old.
- Wait for a matching MyTESY report before completing power, setpoint and preset writes. Return a HomeKit communication error if confirmation times out and recover on a later valid report.
- Ignore polls that began before the command when checking confirmation. Prevent late MQTT connections from sending expired commands.
- Interpret timezone-free ISO timestamps as UTC and reject unrecognised power or heating values.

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
