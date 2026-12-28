// INIT: seed → identity keypair inside the worklet (spec FR-2).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connect, SEED, OTHER_SEED } from './helpers.mjs';

test('INIT returns a 32-byte public key derived from the seed', async () => {
  const { call, close } = connect();
  try {
    const { publicKey } = await call('INIT', { seed: SEED, name: 'Alice' });
    assert.match(publicKey, /^[0-9a-f]{64}$/);
  } finally {
    await close();
  }
});

test('INIT is deterministic: same seed gives same key across sessions', async () => {
  const a = connect();
  const b = connect();
  try {
    const first = await a.call('INIT', { seed: SEED, name: 'Alice' });
    const second = await b.call('INIT', { seed: SEED, name: 'Alice' });
    assert.equal(first.publicKey, second.publicKey);
  } finally {
    await a.close();
    await b.close();
  }
});

test('INIT rejects a bad seed and an empty name', async () => {
  const { call, close } = connect();
  try {
    await assert.rejects(call('INIT', { seed: 'abc', name: 'Alice' }), /seed must be 32 bytes/);
    await assert.rejects(call('INIT', { seed: SEED, name: '   ' }), /name must be/);
  } finally {
    await close();
  }
});

test('INIT again: same seed is harmless, a different seed is rejected', async () => {
  const { call, close } = connect();
  try {
    const first = await call('INIT', { seed: SEED, name: 'Alice' });
    const again = await call('INIT', { seed: SEED, name: 'Alice' });
    assert.equal(again.publicKey, first.publicKey);
    await assert.rejects(call('INIT', { seed: OTHER_SEED, name: 'Bob' }), /already initialised/);
  } finally {
    await close();
  }
});

test('unimplemented commands are rejected, not silently ignored', async () => {
  const { call, close } = connect();
  try {
    await assert.rejects(call('LEAVE_ROOM', { roomId: 'x' }), (err) => err.code === 'UNKNOWN_COMMAND');
  } finally {
    await close();
  }
});
