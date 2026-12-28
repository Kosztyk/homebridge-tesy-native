'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const pkg = require('../package.json');
const schema = require('../config.schema.json');
const example = require('../config.example.json');

test('packaged JavaScript uses only literal require paths', () => {
  const root = path.resolve(__dirname, '..');
  const files = pkg.files.flatMap(entry => entry.endsWith('/')
    ? fs.readdirSync(path.join(root, entry), { recursive: true }).map(name => path.join(entry, name))
    : [entry]);
  assert.ok(files.includes(pkg.main));
  for (const file of files.filter(name => name.endsWith('.js'))) {
    const source = fs.readFileSync(path.join(root, file), 'utf8');
    const literalImport = /\brequire\s*\(\s*(?:'[^'\r\n]*'|"[^"\r\n]*")\s*\)/g;
    assert.doesNotMatch(source.replace(literalImport, ''), /\brequire\s*\(/, file);
  }
});

test('the example provides the required MyTESY settings for the registered platform', () => {
  assert.equal(schema.pluginAlias, 'TesyNative');
  assert.equal(example.platform, schema.pluginAlias);
  assert.deepEqual([...schema.schema.required].sort(), ['password', 'userId', 'username']);
  for (const key of schema.schema.required) {
    assert.ok(Object.hasOwn(schema.schema.properties, key));
    assert.ok(example[key]);
  }
});
