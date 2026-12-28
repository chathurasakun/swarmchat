// Phase 1: rooms and invite codes (spec FR-4, FR-6 paste). No networking yet.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { connect, connectReady } from './helpers.mjs';

const require = createRequire(import.meta.url);
const { encodeInvite, decodeInvite } = require('../../backend/rooms.js');

// --- invite codes (pure functions) ---------------------------------------

test('invite code round trip: topic → code → same topic', () => {
  const topic = Buffer.alloc(32, 7);
  const code = encodeInvite(topic);
  assert.equal(code.length, 52);
  assert.match(code, /^[ybndrfg8ejkmcpqxot1uwisza345h769]+$/); // z-base-32 alphabet
  assert.deepEqual(Buffer.from(decodeInvite(code)), topic);
});

test('invite code: surrounding spaces and upper case are accepted', () => {
  const topic = Buffer.alloc(32, 42);
  const code = encodeInvite(topic);
  assert.deepEqual(Buffer.from(decodeInvite(`  ${code.toUpperCase()}\n`)), topic);
});

test('invite code: bad input gives null, never throws', () => {
  const valid = encodeInvite(Buffer.alloc(32, 1));
  const bad = [
    '',
    '   ',
    null,
    undefined,
    42,
    valid.slice(0, 51), // too short
    valid + 'y', // too long
    valid.slice(0, 51) + '0', // '0' is not in the z-base-32 alphabet
    'hello world',
  ];
  for (const code of bad) assert.equal(decodeInvite(code), null, `expected null for ${JSON.stringify(code)}`);
});

test('invite code: only the canonical code is accepted (one code per room)', () => {
  // 52 chars = 260 bits; the last char's low 4 bits are padding. Changing
  // them decodes to the same 32 bytes but is not the code we handed out.
  const topic = Buffer.alloc(32, 0);
  const code = encodeInvite(topic); // all 'y' (value 0)
  const padded = code.slice(0, 51) + 'b'; // 'b' = value 1: padding bit set
  assert.equal(decodeInvite(padded), null);
});

// --- commands over RPC ---------------------------------------------------

test('commands before INIT are rejected', async () => {
  const { call, close } = connect();
  try {
    await assert.rejects(call('CREATE_ROOM', { name: 'Team' }), /CREATE_ROOM: not initialised/);
    await assert.rejects(call('JOIN_ROOM', { inviteCode: 'x' }), /JOIN_ROOM: not initialised/);
  } finally {
    await close();
  }
});

test('CREATE_ROOM returns a roomId and an invite code for the same topic', async () => {
  const { call, close } = await connectReady();
  try {
    const { roomId, inviteCode } = await call('CREATE_ROOM', { name: 'Team' });
    assert.match(roomId, /^[0-9a-f]{64}$/);
    assert.equal(Buffer.from(decodeInvite(inviteCode)).toString('hex'), roomId);
  } finally {
    await close();
  }
});

test('CREATE_ROOM gives every room a new random topic', async () => {
  const { call, close } = await connectReady();
  try {
    const a = await call('CREATE_ROOM', { name: 'One' });
    const b = await call('CREATE_ROOM', { name: 'Two' });
    assert.notEqual(a.roomId, b.roomId);
  } finally {
    await close();
  }
});

test('CREATE_ROOM rejects an empty or too-long name', async () => {
  const { call, close } = await connectReady();
  try {
    await assert.rejects(call('CREATE_ROOM', { name: '  ' }), /name must be 1-32/);
    await assert.rejects(call('CREATE_ROOM', { name: 'x'.repeat(33) }), /name must be 1-32/);
    await assert.rejects(call('CREATE_ROOM', {}), /name must be 1-32/);
  } finally {
    await close();
  }
});

test('JOIN_ROOM with a code from another device gives the same roomId', async () => {
  const alice = await connectReady();
  const bob = await connectReady('bb'.repeat(32), 'Bob');
  try {
    const created = await alice.call('CREATE_ROOM', { name: 'Team' });
    const joined = await bob.call('JOIN_ROOM', { inviteCode: created.inviteCode });
    assert.equal(joined.roomId, created.roomId);
  } finally {
    await alice.close();
    await bob.close();
  }
});

test('JOIN_ROOM twice is a no-op, including your own room', async () => {
  const { call, close } = await connectReady();
  try {
    const created = await call('CREATE_ROOM', { name: 'Team' });
    const first = await call('JOIN_ROOM', { inviteCode: created.inviteCode });
    const second = await call('JOIN_ROOM', { inviteCode: created.inviteCode });
    assert.equal(first.roomId, created.roomId);
    assert.equal(second.roomId, created.roomId);
  } finally {
    await close();
  }
});

test('JOIN_ROOM rejects invalid codes with a clear error', async () => {
  const { call, close } = await connectReady();
  try {
    await assert.rejects(call('JOIN_ROOM', { inviteCode: 'not-a-code' }), /JOIN_ROOM: invalid invite code/);
    await assert.rejects(call('JOIN_ROOM', { inviteCode: '' }), /JOIN_ROOM: invalid invite code/);
    await assert.rejects(call('JOIN_ROOM', {}), /JOIN_ROOM: invalid invite code/);
  } finally {
    await close();
  }
});
