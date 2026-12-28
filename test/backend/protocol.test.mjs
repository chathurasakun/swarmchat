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

// --- CHAT ----------------------------------------------------------------

const { parseChat, validText, TEXT_MAX } = require('../../backend/protocol.js');
const goodChat = { id: 'ab'.repeat(16), text: 'hello', ts: 1767000000000, seq: 0 };

test('text rule: 1 to 2,000 characters, not only whitespace', () => {
  assert.equal(TEXT_MAX, 2000);
  assert.ok(validText('hi'));
  assert.ok(validText('x'.repeat(2000)));
  assert.ok(validText('  padded  '));
  for (const bad of ['', '   ', '\n\t', 'x'.repeat(2001), null, 42, undefined]) {
    assert.equal(validText(bad), false, JSON.stringify(bad));
  }
});

test('a valid CHAT passes and extra fields are dropped', () => {
  assert.deepEqual(parseChat({ ...goodChat, mine: true, authorKey: 'spoofed' }), goodChat);
});

test('invalid CHATs give null', () => {
  const bad = [
    null,
    'hello',
    {},
    { ...goodChat, id: 'short' },
    { ...goodChat, id: 'AB'.repeat(16) }, // upper-case hex is not what we send
    { ...goodChat, text: '' },
    { ...goodChat, text: 'x'.repeat(2001) },
    { ...goodChat, text: 5 },
    { ...goodChat, ts: '1767000000000' },
    { ...goodChat, ts: -1 },
    { ...goodChat, ts: 1.5 },
    { ...goodChat, seq: -1 },
    { ...goodChat, seq: null },
  ];
  for (const chat of bad) assert.equal(parseChat(chat), null, JSON.stringify(chat));
});
