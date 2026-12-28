// Runs the real worklet entry point (backend/index.js) in Node over an
// in-memory duplex pair, talking to it with bare-rpc exactly as the app does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { duplexPair } from 'node:stream';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const RPC = require('bare-rpc');
const start = require('../../backend/index.js');
const { commands } = require('../../shared/rpc-commands.json');

const SEED = 'aa'.repeat(32);

function connect() {
  const [workletSide, appSide] = duplexPair();
  start({ ipc: workletSide });
  const client = new RPC(appSide);
  const call = async (command, payload) => {
    const req = client.request(commands[command]);
    req.send(JSON.stringify(payload));
    return JSON.parse(await req.reply('utf8'));
  };
  return { call, close: () => { workletSide.destroy(); appSide.destroy(); } };
}

test('INIT returns a 32-byte public key derived from the seed', async () => {
  const { call, close } = connect();
  try {
    const { publicKey } = await call('INIT', { seed: SEED, name: 'Alice' });
    assert.match(publicKey, /^[0-9a-f]{64}$/);
  } finally {
    close();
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
    a.close();
    b.close();
  }
});

test('INIT rejects a bad seed and an empty name', async () => {
  const { call, close } = connect();
  try {
    await assert.rejects(call('INIT', { seed: 'abc', name: 'Alice' }), /seed must be 32 bytes/);
    await assert.rejects(call('INIT', { seed: SEED, name: '   ' }), /name must be/);
  } finally {
    close();
  }
});

test('unimplemented commands are rejected, not silently ignored', async () => {
  const { call, close } = connect();
  try {
    await assert.rejects(call('CREATE_ROOM', { name: 'x' }), (err) => err.code === 'UNKNOWN_COMMAND');
  } finally {
    close();
  }
});
