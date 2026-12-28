'use strict';
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const files = ['index.js', ...fs.readdirSync(path.join(root, 'lib')).filter(n => n.endsWith('.js')).map(n => `lib/${n}`)];
for (const file of files) {
  const r = spawnSync(process.execPath, ['--check', path.join(root, file)], { stdio: 'inherit' });
  if (r.status !== 0) process.exit(r.status || 1);
}
function readJson(file) {
  return JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
}

const pkg = readJson('package.json');
const schema = readJson('config.schema.json');
const example = readJson('config.example.json');
if (!pkg.keywords.includes('homebridge-plugin') || schema.pluginAlias !== 'TesyNative' || schema.pluginType !== 'platform') throw Error('Invalid Homebridge plugin metadata.');
if (example.platform !== schema.pluginAlias) throw Error('Example platform must match the Homebridge schema.');
console.log('JavaScript syntax, JSON and plugin metadata are valid.');
