// Shared test helper: runs the real worklet code (backend/index.js) in Node
// over an in-memory duplex pair, and talks to it with bare-rpc exactly as the
// app does.
//
// Tests never touch the public DHT. By default each backend gets an empty
// bootstrap list (an isolated DHT of one); two-peer tests pass a local
// hyperdht testnet instead.
import { duplexPair } from 'node:stream';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const RPC = require('bare-rpc');
const { createBackend } = require('../../backend/index.js');
const { commands, events } = require('../../shared/rpc-commands.json');

export const SEED = 'aa'.repeat(32);
export const OTHER_SEED = 'bb'.repeat(32);

const eventNames = new Map(Object.entries(events).map(([name, id]) => [id, name]));

export function connect({ bootstrap = [] } = {}) {
  const [workletSide, appSide] = duplexPair();
  const backend = createBackend(workletSide, { bootstrap });

  // Every event the worklet emits, in order, plus anyone waiting for one.
  const received = [];
  const waiters = new Set();
  const client = new RPC(appSide, (req) => {
    const name = eventNames.get(req.command);
    if (!name) return;
    const event = { name, payload: JSON.parse(req.data.toString()) };
    received.push(event);
    for (const w of waiters) if (w.match(event)) w.resolve(event);
  });

  const call = async (command, payload) => {
    const req = client.request(commands[command]);
    req.send(JSON.stringify(payload));
    return JSON.parse(await req.reply('utf8'));
  };

  /** Resolve with the first event (past or future) matching name + predicate. */
  const waitFor = (name, predicate = () => true, timeoutMs = 15000) => {
    const match = (e) => e.name === name && predicate(e.payload);
    const seen = received.find(match);
    if (seen) return Promise.resolve(seen.payload);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        waiters.delete(waiter);
        reject(new Error(`timed out waiting for ${name}`));
      }, timeoutMs);
      const waiter = {
        match,
        resolve: (e) => {
          clearTimeout(timer);
          waiters.delete(waiter);
          resolve(e.payload);
        },
      };
      waiters.add(waiter);
    });
  };

  return {
    call,
    waitFor,
    events: (name) => received.filter((e) => e.name === name).map((e) => e.payload),
    close: async () => {
      await backend.close();
      workletSide.destroy();
      appSide.destroy();
    },
  };
}

/** connect() + INIT, for tests that need an identity. */
export async function connectReady(seed = SEED, name = 'Alice', opts) {
  const session = connect(opts);
  const { publicKey } = await session.call('INIT', { seed, name });
  session.publicKey = publicKey;
  return session;
}
