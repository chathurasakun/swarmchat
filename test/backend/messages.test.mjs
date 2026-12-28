// Phase 3: SEND_MESSAGE rules on a single device (spec FR-14, FR-19).
// No peers needed: an isolated DHT, messages just echo back as MESSAGE.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connect, connectReady } from './helpers.mjs';

test('SEND_MESSAGE before INIT is rejected', async () => {
  const { call, close } = connect();
  try {
    await assert.rejects(call('SEND_MESSAGE', { roomId: 'x', text: 'hi' }), /SEND_MESSAGE: not initialised/);
  } finally {
    await close();
  }
});

test('SEND_MESSAGE to an unknown room is rejected', async () => {
  const { call, close } = await connectReady();
  try {
    await assert.rejects(call('SEND_MESSAGE', { roomId: 'ab'.repeat(32), text: 'hi' }), /unknown room/);
    await assert.rejects(call('SEND_MESSAGE', { text: 'hi' }), /unknown room/);
  } finally {
    await close();
  }
});

test('SEND_MESSAGE rejects empty, whitespace-only and over-2,000-character text', async () => {
  const { call, close } = await connectReady();
  try {
    const { roomId } = await call('CREATE_ROOM', { name: 'Team' });
    for (const text of ['', '   ', 'x'.repeat(2001), undefined]) {
      await assert.rejects(call('SEND_MESSAGE', { roomId, text }), /text must be 1-2000 characters/);
    }
    // Exactly 2,000 is fine.
    await call('SEND_MESSAGE', { roomId, text: 'x'.repeat(2000) });
  } finally {
    await close();
  }
});

test('your own message comes back as MESSAGE with mine: true and rising seq', async () => {
  const session = await connectReady();
  try {
    const { roomId } = await session.call('CREATE_ROOM', { name: 'Team' });
    const first = await session.call('SEND_MESSAGE', { roomId, text: 'one' });
    const second = await session.call('SEND_MESSAGE', { roomId, text: 'two' });

    assert.match(first.id, /^[0-9a-f]{32}$/);
    assert.notEqual(first.id, second.id);
    assert.ok(Number.isSafeInteger(first.ts));

    const echoed = await session.waitFor('MESSAGE', (p) => p.message.id === second.id);
    assert.deepEqual(echoed.message, {
      id: second.id,
      roomId,
      authorKey: session.publicKey,
      authorName: 'Alice',
      text: 'two',
      ts: second.ts,
      seq: 1,
      mine: true,
    });
    assert.deepEqual(
      session.events('MESSAGE').map((p) => p.message.seq),
      [0, 1],
    );
  } finally {
    await session.close();
  }
});
