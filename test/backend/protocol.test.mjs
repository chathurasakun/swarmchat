// HELLO validation: peers are untrusted, so bad input is rejected, never thrown.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { makeHello, parseHello, APP_VERSION } = require('../../backend/protocol.js');

test('a valid HELLO round-trips', () => {
  assert.deepEqual(parseHello(makeHello('Alice')), { name: 'Alice', appVersion: APP_VERSION });
});

test('HELLO names are trimmed', () => {
  assert.equal(parseHello({ name: '  Bob ', appVersion: '1' }).name, 'Bob');
});

test('invalid HELLOs give null', () => {
  const bad = [
    null,
    'Alice',
    42,
    {},
    { name: '', appVersion: '1' },
    { name: '   ', appVersion: '1' },
    { name: 'x'.repeat(33), appVersion: '1' },
    { name: 7, appVersion: '1' },
    { name: 'Alice' },
    { name: 'Alice', appVersion: 'v'.repeat(33) },
  ];
  for (const hello of bad) assert.equal(parseHello(hello), null, JSON.stringify(hello));
});
