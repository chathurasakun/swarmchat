// Shared test helper: runs the real worklet entry point (backend/index.js) in
// Node over an in-memory duplex pair, and talks to it with bare-rpc exactly
// as the app does.
import { duplexPair } from 'node:stream';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const RPC = require('bare-rpc');
const start = require('../../backend/index.js');
const { commands } = require('../../shared/rpc-commands.json');

export const SEED = 'aa'.repeat(32);
export const OTHER_SEED = 'bb'.repeat(32);

export function connect() {
  const [workletSide, appSide] = duplexPair();
  start({ ipc: workletSide });
  const client = new RPC(appSide);
  const call = async (command, payload) => {
    const req = client.request(commands[command]);
    req.send(JSON.stringify(payload));
    return JSON.parse(await req.reply('utf8'));
  };
  return {
    call,
    close: () => {
      workletSide.destroy();
      appSide.destroy();
    },
  };
}

/** connect() + INIT, for tests that need an identity. */
export async function connectReady(seed = SEED, name = 'Alice') {
  const session = connect();
  await session.call('INIT', { seed, name });
  return session;
}
