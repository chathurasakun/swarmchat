#!/usr/bin/env node
// Dev tool: a Swarmchat peer in your terminal, running the same backend code
// as the app (backend/index.js) on the public DHT. Handy for testing the app
// with only one phone.
//
//   npm run peer -- --create          create a room and print its invite code
//   npm run peer -- <invite code>     join a room
//
// Then type a line and press Enter to send it. Ctrl+C to quit.
// Needs Node 22 or 24 (see .nvmrc).

const { duplexPair } = require('node:stream');
const crypto = require('node:crypto');
const readline = require('node:readline');
const RPC = require('bare-rpc');
const { createBackend } = require('../backend/index.js');
const { commands, events } = require('../shared/rpc-commands.json');

const arg = process.argv[2];
if (!arg) {
  console.log('Usage: npm run peer -- --create | <invite code>');
  process.exit(1);
}

const eventNames = new Map(Object.entries(events).map(([name, id]) => [id, name]));
const [workletSide, appSide] = duplexPair();
const backend = createBackend(workletSide);
const started = Date.now();
const elapsed = () => `${((Date.now() - started) / 1000).toFixed(1)}s`;
const short = (key) => `${key.slice(0, 6)}…`;

const client = new RPC(appSide, (req) => {
  const name = eventNames.get(req.command);
  const p = JSON.parse(req.data.toString());
  if (name === 'PEER_JOINED') console.log(`[${elapsed()}] + ${p.name} (${short(p.peerKey)}) joined`);
  if (name === 'PEER_LEFT') console.log(`[${elapsed()}] - ${short(p.peerKey)} left`);
  if (name === 'ROOM_STATUS') console.log(`[${elapsed()}] status: ${p.status} · ${p.peers} peer(s)`);
  if (name === 'ERROR') console.log(`[${elapsed()}] ! ${p.code}: ${p.message}`);
  if (name === 'MESSAGE' && !p.message.mine) {
    const m = p.message;
    console.log(`[${elapsed()}] ${m.authorName}: ${m.text}   (delivered in ${Date.now() - m.ts} ms)`);
  }
});

async function call(command, payload) {
  const req = client.request(commands[command]);
  req.send(JSON.stringify(payload));
  return JSON.parse(await req.reply('utf8'));
}

(async () => {
  const name = `Terminal-${crypto.randomInt(1000).toString().padStart(3, '0')}`;
  await call('INIT', { seed: crypto.randomBytes(32).toString('hex'), name });
  console.log(`You are ${name}`);

  let roomId;
  if (arg === '--create') {
    const created = await call('CREATE_ROOM', { name: 'Terminal room' });
    roomId = created.roomId;
    console.log(`Invite code: ${created.inviteCode}`);
  } else {
    roomId = (await call('JOIN_ROOM', { inviteCode: arg })).roomId;
  }
  console.log('Finding peers on the DHT… type a message and press Enter to send.\n');

  // Sends one line at a time, in order.
  let sending = Promise.resolve();
  const rl = readline.createInterface({ input: process.stdin });
  rl.on('line', (text) => {
    if (!text.trim()) return;
    sending = sending.then(() =>
      call('SEND_MESSAGE', { roomId, text }).catch((err) => console.log(`! ${err.message}`)),
    );
  });

  const quit = async () => {
    await backend.close();
    process.exit(0);
  };
  process.on('SIGINT', quit);
  // Input ended (e.g. piped text): let the last messages go out, then leave.
  rl.on('close', () => sending.then(() => setTimeout(quit, 1000)));
})().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
