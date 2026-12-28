// Phase 2: two (or three) real backends find each other over a local DHT
// testnet, exchange HELLO and report peers (spec FR-9, FR-10, FR-12).
//
// Everything runs on 127.0.0.1: no public DHT, no internet needed.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { connectReady } from './helpers.mjs';

const require = createRequire(import.meta.url);
const createTestnet = require('hyperdht/testnet');

let testnet;
before(async () => {
  testnet = await createTestnet(3);
});
after(async () => {
  await testnet.destroy();
});

const peer = (seed, name) => connectReady(seed, name, { bootstrap: testnet.bootstrap });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('a new room starts as searching with 0 peers', async () => {
  const alice = await peer('a1'.repeat(32), 'Alice');
  try {
    const { roomId } = await alice.call('CREATE_ROOM', { name: 'Team' });
    const status = await alice.waitFor('ROOM_STATUS', (p) => p.roomId === roomId);
    assert.deepEqual(status, { roomId, status: 'searching', peers: 0 });
  } finally {
    await alice.close();
  }
});

test('create + join: both sides see each other with name and public key', async () => {
  const alice = await peer('a2'.repeat(32), 'Alice');
  const bob = await peer('b2'.repeat(32), 'Bob');
  try {
    const { roomId, inviteCode } = await alice.call('CREATE_ROOM', { name: 'Team' });
    await bob.call('JOIN_ROOM', { inviteCode });

    const [seenByAlice, seenByBob] = await Promise.all([
      alice.waitFor('PEER_JOINED', (p) => p.roomId === roomId),
      bob.waitFor('PEER_JOINED', (p) => p.roomId === roomId),
    ]);
    // The peer key IS the identity key, because Hyperswarm uses the INIT keypair.
    assert.deepEqual(seenByAlice, { roomId, peerKey: bob.publicKey, name: 'Bob' });
    assert.deepEqual(seenByBob, { roomId, peerKey: alice.publicKey, name: 'Alice' });

    const status = await alice.waitFor('ROOM_STATUS', (p) => p.roomId === roomId && p.peers === 1);
    assert.equal(status.status, 'connected');
  } finally {
    await alice.close();
    await bob.close();
  }
});

test('when a peer shuts down, the other side gets PEER_LEFT and back to searching', async () => {
  const alice = await peer('a3'.repeat(32), 'Alice');
  const bob = await peer('b3'.repeat(32), 'Bob');
  try {
    const { roomId, inviteCode } = await alice.call('CREATE_ROOM', { name: 'Team' });
    await bob.call('JOIN_ROOM', { inviteCode });
    await alice.waitFor('PEER_JOINED', (p) => p.roomId === roomId);

    await bob.close();

    const left = await alice.waitFor('PEER_LEFT', (p) => p.roomId === roomId);
    assert.deepEqual(left, { roomId, peerKey: bob.publicKey });
    await alice.waitFor(
      'ROOM_STATUS',
      (p) => p.roomId === roomId && p.status === 'searching' && p.peers === 0,
    );
    // Announced once, left once.
    assert.equal(alice.events('PEER_JOINED').filter((p) => p.roomId === roomId).length, 1);
  } finally {
    await alice.close();
    await bob.close();
  }
});

test('peers only meet in rooms they share; joining later reuses the connection', async () => {
  const alice = await peer('a4'.repeat(32), 'Alice');
  const bob = await peer('b4'.repeat(32), 'Bob');
  try {
    const shared = await alice.call('CREATE_ROOM', { name: 'Shared' });
    const other = await alice.call('CREATE_ROOM', { name: 'Alice only' });
    await bob.call('JOIN_ROOM', { inviteCode: shared.inviteCode });
    await alice.waitFor('PEER_JOINED', (p) => p.roomId === shared.roomId);

    // Alice and Bob are now connected, but Bob is not in the other room.
    await sleep(500);
    assert.equal(alice.events('PEER_JOINED').filter((p) => p.roomId === other.roomId).length, 0);

    // Bob joins the second room: the channel opens over the existing connection.
    await bob.call('JOIN_ROOM', { inviteCode: other.inviteCode });
    const joined = await alice.waitFor('PEER_JOINED', (p) => p.roomId === other.roomId);
    assert.equal(joined.name, 'Bob');
  } finally {
    await alice.close();
    await bob.close();
  }
});

test('three peers in one room all see each other', async () => {
  const alice = await peer('a5'.repeat(32), 'Alice');
  const bob = await peer('b5'.repeat(32), 'Bob');
  const carol = await peer('c5'.repeat(32), 'Carol');
  try {
    const { roomId, inviteCode } = await alice.call('CREATE_ROOM', { name: 'Team' });
    await bob.call('JOIN_ROOM', { inviteCode });
    await carol.call('JOIN_ROOM', { inviteCode });

    for (const p of [alice, bob, carol]) {
      await p.waitFor('ROOM_STATUS', (s) => s.roomId === roomId && s.peers === 2);
    }
  } finally {
    await alice.close();
    await bob.close();
    await carol.close();
  }
});

// --- Phase 3: live messages (FR-14, FR-19) --------------------------------

async function pairUp(prefix) {
  const alice = await peer(`${prefix}a`.padEnd(64, 'a'), 'Alice');
  const bob = await peer(`${prefix}b`.padEnd(64, 'b'), 'Bob');
  const { roomId, inviteCode } = await alice.call('CREATE_ROOM', { name: 'Team' });
  await bob.call('JOIN_ROOM', { inviteCode });
  await Promise.all([
    alice.waitFor('PEER_JOINED', (p) => p.roomId === roomId),
    bob.waitFor('PEER_JOINED', (p) => p.roomId === roomId),
  ]);
  return { alice, bob, roomId, inviteCode };
}

test('messages travel both ways with the right author', async () => {
  const { alice, bob, roomId } = await pairUp('6');
  try {
    const sent = await alice.call('SEND_MESSAGE', { roomId, text: 'hello Bob 👋' });
    const atBob = await bob.waitFor('MESSAGE', (p) => p.message.id === sent.id);
    assert.deepEqual(atBob.message, {
      id: sent.id,
      roomId,
      authorKey: alice.publicKey,
      authorName: 'Alice',
      text: 'hello Bob 👋',
      ts: sent.ts,
      seq: 0,
      mine: false,
    });

    const reply = await bob.call('SEND_MESSAGE', { roomId, text: 'hi Alice' });
    const atAlice = await alice.waitFor('MESSAGE', (p) => p.message.id === reply.id);
    assert.equal(atAlice.message.authorKey, bob.publicKey);
    assert.equal(atAlice.message.authorName, 'Bob');
    assert.equal(atAlice.message.mine, false);
  } finally {
    await alice.close();
    await bob.close();
  }
});

test('messages arrive in the order they were sent', async () => {
  const { alice, bob, roomId } = await pairUp('7');
  try {
    const texts = Array.from({ length: 20 }, (_, i) => `message ${i}`);
    for (const text of texts) await alice.call('SEND_MESSAGE', { roomId, text });
    await bob.waitFor('MESSAGE', (p) => p.message.text === 'message 19');
    const received = bob.events('MESSAGE').map((p) => p.message);
    assert.deepEqual(
      received.map((m) => m.text),
      texts,
    );
    assert.deepEqual(
      received.map((m) => m.seq),
      texts.map((_, i) => i),
    );
  } finally {
    await alice.close();
    await bob.close();
  }
});

test('a message only goes to the room it was sent in', async () => {
  const { alice, bob, roomId } = await pairUp('8');
  try {
    const other = await alice.call('CREATE_ROOM', { name: 'Other' });
    await bob.call('JOIN_ROOM', { inviteCode: other.inviteCode });
    await alice.waitFor('PEER_JOINED', (p) => p.roomId === other.roomId);

    const sent = await alice.call('SEND_MESSAGE', { roomId: other.roomId, text: 'only here' });
    const atBob = await bob.waitFor('MESSAGE', (p) => p.message.id === sent.id);
    assert.equal(atBob.roomId, other.roomId);
    assert.equal(bob.events('MESSAGE').filter((p) => p.roomId === roomId).length, 0);
  } finally {
    await alice.close();
    await bob.close();
  }
});

test('a bad CHAT from a peer is dropped with ERROR, and the chat keeps working', async () => {
  // A hand-made "rogue" peer that speaks swarmchat/v1 but sends junk.
  const Hyperswarm = require('hyperswarm');
  const Protomux = require('protomux');
  const c = require('compact-encoding');
  const { decodeInvite } = require('../../backend/rooms.js');

  const alice = await peer('9a'.padEnd(64, 'a'), 'Alice');
  const rogue = new Hyperswarm({ bootstrap: testnet.bootstrap });
  try {
    const { roomId, inviteCode } = await alice.call('CREATE_ROOM', { name: 'Team' });
    const topic = Buffer.from(decodeInvite(inviteCode));

    const opened = new Promise((resolve) => {
      rogue.on('connection', (socket) => {
        socket.on('error', () => {});
        const channel = Protomux.from(socket).createChannel({
          protocol: 'swarmchat/v1',
          id: topic,
          handshake: c.json,
          onopen: () => resolve(chat),
        });
        const chat = channel.addMessage({ encoding: c.json });
        channel.open({ name: 'Rogue', appVersion: '0.1.0' });
      });
    });
    rogue.join(topic, { server: true, client: true });
    const chat = await opened;
    await alice.waitFor('PEER_JOINED', (p) => p.name === 'Rogue');

    chat.send({ id: 'nope', text: '', ts: -1, seq: 'x' });
    const error = await alice.waitFor('ERROR', (p) => p.code === 'BAD_PEER_MESSAGE');
    assert.equal(error.roomId, roomId);

    // Same connection still works for a valid message afterwards.
    chat.send({ id: 'cd'.repeat(16), text: 'sorry', ts: Date.now(), seq: 0 });
    const ok = await alice.waitFor('MESSAGE', (p) => p.message.text === 'sorry');
    assert.equal(ok.message.authorName, 'Rogue');
    assert.equal(alice.events('MESSAGE').length, 1);
  } finally {
    await rogue.destroy();
    await alice.close();
  }
});
