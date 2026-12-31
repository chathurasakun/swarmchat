# M1 code tour: read the code, understand the app

This is a guided walk through every file M1 added or changed, in the order a message travels. Each stop has:

- **What it's for**: two or three sentences
- **The code that matters**: copied from the real file, with a plain explanation under each block
- **Why it's done this way**: where the simple version would have been wrong
- **Check yourself**: a few questions, with answers you can unfold

You don't need to know P2P networking. You do need to be comfortable reading JavaScript and TypeScript.

**Pace:** one stop per sitting. Stop 6 (`swarm.js`) is the heart of it, so it's split in two.

---

## The map

```
┌──────────────────── Phone ─────────────────────┐
│                                                │
│  React Native thread (Hermes)                  │
│    src/app/index.tsx      the screen    Stop 8 │
│    src/dev/useDevChat.ts  events → UI   Stop 7 │
│    src/rpc/client.ts      typed calls   Stop 1 │
│    src/worklet/boot.ts    start worklet Stop 1 │
│             │   ▲                              │
│    commands │   │ events      (bare-rpc over   │
│             ▼   │              a local pipe)   │
│  Bare worklet thread (the P2P core)            │
│    backend/index.js     router          Stop 2 │
│    backend/handlers.js  the commands    Stop 3 │
│    backend/rooms.js     rooms + codes   Stop 4 │
│    backend/protocol.js  peer messages   Stop 5 │
│    backend/swarm.js     peers, channels Stop 6 │
│                                                │
└─────────────────────┬──────────────────────────┘
                      │ encrypted UDP (Hyperswarm)
                      ▼
               The other phone
```

The rule that shapes everything: **the screen never touches the network.** React Native sends *commands* and listens to *events*. All the P2P work happens in the worklet, a separate JavaScript engine on the phone.

### Libraries you'll meet

| Library | Where | What it gives us |
|---|---|---|
| **bare-rpc** | both sides | Commands with replies, and one-way events, over one stream |
| **b4a** | worklet | "Buffer for all": byte helpers (`from`, `toString`, `equals`) that work in Bare, Node and React Native |
| **hypercore-crypto** | worklet | Ed25519 key pairs from a seed, and secure random bytes |
| **z32** | worklet | z-base-32 encoding for invite codes (easy-to-read letters and digits) |
| **hyperswarm** | worklet | Finds peers on the public DHT by topic and gives one encrypted connection per peer |
| **protomux** | worklet | Splits one connection into named channels, each with typed messages |
| **compact-encoding** | worklet | Turns messages into bytes and back; we use its `json` codec |
| **expo-crypto** | app | Random bytes on the phone (for the seed and the default name) |

---

## Stop 1 · The bridge: contract, client, boot

**Files:** `shared/rpc-commands.json`, `src/rpc/contract.ts`, `src/rpc/client.ts`, `src/worklet/boot.ts`

**What it's for.** React Native and the worklet are two separate JavaScript worlds that can only send bytes to each other. This stop is the agreement on *what* those bytes mean, and the code that starts the worklet.

### The shared ID list

```json
{
  "commands": { "INIT": 1, "CREATE_ROOM": 2, "JOIN_ROOM": 3, "LEAVE_ROOM": 4,
                "SEND_MESSAGE": 5, "LOAD_HISTORY": 6, "SET_TYPING": 7, "LIST_ROOMS": 8 },
  "events":   { "PEER_JOINED": 100, "PEER_LEFT": 101, "MESSAGE": 102,
                "TYPING": 103, "ROOM_STATUS": 104, "ERROR": 105 }
}
```

On the wire, a command is only a **number**. This one file is read by **both** sides, so they can never disagree about what "5" means. M1 implements 1, 2, 3 and 5; the rest come later.

### The types

```ts
export type CommandMap = {
  INIT: { req: { seed: string; name: string }; res: { publicKey: string } };
  CREATE_ROOM: { req: { name: string }; res: { roomId: string; inviteCode: string } };
  JOIN_ROOM: { req: { inviteCode: string }; res: { roomId: string } };
  SEND_MESSAGE: { req: { roomId: string; text: string }; res: { id: string; ts: number } };
  // ...
};
```

For each command: what goes in (`req`) and what comes back (`res`). TypeScript checks every call against this, so `request('JOIN_ROOM', { code: 'x' })` fails to compile.

```ts
type Exact<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never;
const _commandsMatch: Exact<CommandName, keyof CommandMap> = true;
```

A compile-time safety net. If someone adds a command to the JSON file but forgets its types (or the other way round), `true` can't be assigned and the build fails.

### The client

```ts
async request<C extends CommandName>(command: C, payload: CommandMap[C]['req']) {
  const req = this.rpc.request(CommandIds[command]);
  req.send(JSON.stringify(payload));
  const reply = await req.reply('utf8');
  return JSON.parse((reply as string) || '{}');
}
```

Turns a typed call into bytes: look up the number, send the payload as JSON, wait for the reply, parse it. If the worklet throws an error, `req.reply` rejects, so the caller's `await` throws too.

```ts
this.rpc = new RPC(stream, (req) => {
  const name = eventNames.get(req.command);
  ...
  for (const listener of this.listeners) listener({ name, payload } as AnyEvent);
});
```

Anything the worklet sends *to* us is an event. We turn its number back into a name and hand it to everyone who subscribed with `onEvent`.

### Booting the worklet

```ts
const g = globalThis as typeof globalThis & { __swarmchatWorklet?: Promise<Booted> };

export function bootWorklet(): Promise<Booted> {
  if (!g.__swarmchatWorklet) {
    const booting = (async () => {
      const started = Date.now();
      const { ipc } = await backend.start();
      return { client: new RpcClient(ipc), bootMs: Date.now() - started };
    })();
    g.__swarmchatWorklet = booting;
    booting.catch(() => { g.__swarmchatWorklet = undefined; });
  }
  return g.__swarmchatWorklet;
}
```

Starts the worklet **once**, wraps its pipe (`ipc`) in our client, and times it (the "Boot ms" on screen). If booting fails, the stored promise is cleared so a later call can retry.

> **Why `globalThis`?** In development, Fast Refresh re-runs this file after every edit. A normal module variable would be reset, a *second* worklet would start with a new identity, and the first would keep running unseen. That really happened in Phase 4 (decision D18). `globalThis` survives Fast Refresh.

### Check yourself

<details><summary>1. Why are the command IDs in a JSON file instead of in the TypeScript code?</summary>

The worklet is plain JavaScript in a different engine and can't import TypeScript. A JSON file can be read by both sides, so there's one source of truth.
</details>

<details><summary>2. What happens on the React Native side if a handler in the worklet throws?</summary>

bare-rpc sends the error back as the reply, `req.reply()` rejects, and the `await client.request(...)` throws. Stop 7 shows the screen catching it into `lastError`.
</details>

---

## Stop 2 · The worklet's front door: `backend/index.js`

**What it's for.** The worklet's entry point. It connects incoming commands to their handlers and gives the handlers a way to send events back.

```js
function emit(name, payload) {
  rpc.event(events[name]).send(b4a.from(JSON.stringify(payload)))
}
```

An event is a message with **no reply**: "a peer joined", "a message arrived". The name becomes its number, the payload becomes JSON bytes. bare-rpc quietly drops events sent after shutdown, so calling this while closing is safe.

```js
const handlers = createHandlers({ emit, bootstrap: opts.bootstrap })
const router = new RPC.CommandRouter()

for (const [name, id] of Object.entries(commands)) {
  const handler = handlers[name]
  if (!handler) continue // not implemented yet: bare-rpc rejects with UNKNOWN_COMMAND

  router.respond(id, async (req, data) => {
    const payload = data && data.byteLength ? JSON.parse(b4a.toString(data)) : {}
    const result = await handler(payload)
    return b4a.from(JSON.stringify(result ?? {}))
  })
}
```

For every command in the shared list that has a handler: decode the JSON, call the handler, encode its result. **All JSON handling happens here, in one place**, so the handlers work with plain objects. Commands without a handler (such as `LEAVE_ROOM`) aren't registered, and bare-rpc answers them with `UNKNOWN_COMMAND` instead of ignoring them.

```js
module.exports = function start({ ipc }) {
  return createBackend(ipc)
}
module.exports.createBackend = createBackend
```

`start` is what expo-bare-kit calls on the phone. `createBackend` is also exported so **tests can run the exact same code in Node**, with a local test network passed in through `opts.bootstrap`.

### Check yourself

<details><summary>1. What's the difference between a command and an event?</summary>

A command comes from React Native and always gets a reply (or an error). An event comes from the worklet, has no reply, and can happen at any time (a peer joins, a message arrives).
</details>

<details><summary>2. Why split <code>createBackend</code> out of <code>start</code>?</summary>

So tests can call it with options (a local DHT) and an in-memory stream instead of a real worklet pipe.
</details>

---

## Stop 3 · What each command does: `backend/handlers.js`

**What it's for.** The logic behind INIT, CREATE_ROOM, JOIN_ROOM and SEND_MESSAGE. It **checks every input**, then hands the real work to `rooms.js` and `swarm.js`.

### State it keeps

```js
let identity = null
let network = null // started by INIT, because it needs the identity keypair
const rooms = new Rooms()

function requireInit(command) {
  if (!identity) throw new Error(`${command}: not initialised`)
}
```

Everything lives inside the worklet, including the **secret key, which never goes back to React Native**. Every command except INIT starts with `requireInit`, so you can't make a room before you have an identity.

### INIT: who am I?

```js
const keyPair = crypto.keyPair(b4a.from(seed, 'hex'))

if (identity) {
  if (!b4a.equals(identity.keyPair.publicKey, keyPair.publicKey)) {
    throw new Error('INIT: already initialised')
  }
} else {
  identity = { keyPair, name: name.trim() }
  network = new Network({ keyPair, name: identity.name, bootstrap, emit })
}
return { publicKey: b4a.toString(identity.keyPair.publicKey, 'hex') }
```

- The 32-byte **seed** (from React Native) becomes an **Ed25519 key pair**. The same seed always gives the same keys, which is how identity will survive restarts once M3 saves the seed securely. Until then, the seed is as secret as the key.
- The **network starts here**, because Hyperswarm needs the key pair (Stop 6 explains why it's the *same* key pair).
- INIT twice with the same seed is harmless. With a different seed it's rejected, because one worklet has exactly one identity.

### CREATE_ROOM and JOIN_ROOM

```js
CREATE_ROOM({ name }) {
  requireInit('CREATE_ROOM')
  if (!validRoomName(name)) throw new Error(...)
  const room = rooms.create(name)
  network.join(room)
  return { roomId: room.roomId, inviteCode: room.inviteCode }
},

JOIN_ROOM({ inviteCode }) {
  requireInit('JOIN_ROOM')
  const topic = decodeInvite(inviteCode)
  if (!topic) throw new Error('JOIN_ROOM: invalid invite code')
  const { room } = rooms.join(topic)
  network.join(room) // no-op if already joined
  return { roomId: room.roomId }
},
```

The same shape for both: check the input, record the room (`rooms.js`), start finding peers for it (`swarm.js`). The only difference is where the topic comes from: **fresh random bytes** when creating, **decoded from the code** when joining.

### SEND_MESSAGE

```js
const message = {
  id: b4a.toString(crypto.randomBytes(16), 'hex'),
  text,
  ts: Date.now(),
  seq: room.seq++
}
network.send(room.roomId, message)
return { id: message.id, ts: message.ts }
```

| Field | Why |
|---|---|
| `id` | 16 random bytes (32 hex characters). Unique, so the screen can ignore duplicates |
| `text` | Already checked: 1–2,000 characters, not only spaces |
| `ts` | Sender's clock, used for the time shown and the delay in ms |
| `seq` | 0, 1, 2… per room. In M3 this becomes the message's position in your own log |

Notice what's **not** there: no author. Stop 6 explains why.

### Check yourself

<details><summary>1. Why does INIT, not app start, create the network?</summary>

Hyperswarm needs the identity key pair, and that only exists after INIT.
</details>

<details><summary>2. What stops someone sending a message to a room they haven't joined?</summary>

`rooms.get(roomId)` returns null for unknown rooms, and the handler throws `SEND_MESSAGE: unknown room`.
</details>

<details><summary>3. What's <code>seq</code> for in M1, and what will it be in M3?</summary>

In M1 it's a simple per-room counter of your own messages. In M3 it becomes your Hypercore length: each message's index in your append-only log.
</details>

---

## Stop 4 · Rooms and invite codes: `backend/rooms.js`

**What it's for.** Keeps the list of rooms you're in, and turns a room into an invite code and back.

**The key idea: a room is just 32 random bytes, called the *topic*.** There's no server, no room record anywhere. Anyone who knows the 32 bytes can find the others in the room. The invite code is those bytes written as text.

### Invite codes

```js
function encodeInvite(topic) {
  return z32.encode(topic)
}
```

z-base-32 writes bytes using 32 characters chosen to avoid lookalikes (no `0`/`o` or `1`/`l` confusion). 32 bytes become **52 characters**.

```js
function decodeInvite(code) {
  if (typeof code !== 'string') return null
  const clean = code.trim().toLowerCase()
  ...
  try {
    topic = z32.decode(clean)
  } catch {
    return null // character outside the z-base-32 alphabet
  }
  if (topic.byteLength !== TOPIC_BYTES) return null
  if (encodeInvite(topic) !== clean) return null
  return topic
}
```

- Forgiving where it's safe: spaces around the code and capital letters are fine.
- **Never throws**: a bad code gives `null`, and the handler turns that into a clear error.
- **The last check** matters: 52 characters × 5 bits = 260 bits, but a topic is 256 bits. The 4 spare bits mean several slightly different codes could decode to the *same* room. Re-encoding and comparing means only the one exact code is accepted (D11).

### The room list

```js
create(name) {
  const topic = crypto.randomBytes(TOPIC_BYTES)
  return this._add(topic, name.trim())
}

join(topic) {
  const existing = this.get(b4a.toString(topic, 'hex'))
  if (existing) return { room: existing, created: false }
  const room = this._add(topic, `Room ${encodeInvite(topic).slice(0, 4)}`)
  return { room, created: true }
}
```

- `create` makes new random bytes; `join` uses bytes from a code. Joining a room you're already in, including your own, changes nothing.
- The joiner sees a **placeholder name** like `Room 4yce`, because the creator's room name isn't sent to peers yet. That's a known M1 limit.

```js
const room = {
  roomId: b4a.toString(topic, 'hex'), // the topic again, as text: easy to use as a key
  topic,                             // the raw bytes, for Hyperswarm
  name,
  inviteCode: encodeInvite(topic),
  seq: 0
}
```

`roomId` and `inviteCode` are both just **the topic in different spellings**: hex for code, z32 for people.

### Check yourself

<details><summary>1. If I know a room's invite code, what else do I need to join it?</summary>

Nothing. The code *is* the room. That's why the README says to share codes only with people you trust.
</details>

<details><summary>2. Why reject codes that decode correctly but aren't "canonical"?</summary>

So every room has exactly one code. Otherwise two different-looking codes would open the same room, which is confusing and could hide mistakes.
</details>

---

## Stop 5 · What peers may say: `backend/protocol.js`

**What it's for.** Defines the two messages phones send each other, HELLO and CHAT, and **checks everything a peer sends**. Peers are untrusted: another phone could be running modified code.

```js
const PROTOCOL = 'swarmchat/v1'
const helloEncoding = c.json
const chatEncoding = c.json
```

`swarmchat/v1` is the name of our channel type (Stop 6). Both messages travel as JSON for now, because it's easy to read while debugging. A compact binary format could replace it later.

### HELLO

```js
function makeHello(name) {
  return { name, appVersion: APP_VERSION }
}

function parseHello(hello) {
  if (!hello || typeof hello !== 'object') return null
  const { name, appVersion } = hello
  if (typeof name !== 'string') return null
  const clean = name.trim()
  if (clean.length === 0 || clean.length > NAME_MAX) return null
  if (typeof appVersion !== 'string' || appVersion.length > 32) return null
  return { name: clean, appVersion }
}
```

HELLO says "my name and my app version". There's no room field: the channel it arrives on already *is* the room.

### CHAT

```js
function parseChat(chat) {
  if (!chat || typeof chat !== 'object') return null
  const { id, text, ts, seq } = chat
  if (typeof id !== 'string' || !/^[0-9a-f]{32}$/.test(id)) return null
  if (!validText(text)) return null
  if (!Number.isSafeInteger(ts) || ts < 0) return null
  if (!Number.isSafeInteger(seq) || seq < 0) return null
  return { id, text, ts, seq }
}
```

Every field is checked for type and range. Then it **returns a new object with only the four known fields**. Anything else a peer adds, such as `authorName: "Your bank"` or `mine: true`, is thrown away.

> **Pattern: parse, don't trust.** `parseHello` and `parseChat` never throw. They return a clean object or `null`. The caller decides what to do with `null`, and the rest of the code only ever sees clean data.

```js
function validText(text) {
  return typeof text === 'string' && text.trim().length > 0 && text.length <= TEXT_MAX
}
```

One rule used **twice**: for your own sends (in `handlers.js`) and for peers' messages. So the two can't drift apart.

### Check yourself

<details><summary>1. Why is <code>validText</code> used on incoming messages too, when the sender already checked?</summary>

The sender might not be running our code. Anything that arrives over the network has to be checked again.
</details>

<details><summary>2. What would go wrong if <code>parseChat</code> returned the original object instead of a new one?</summary>

Extra fields from the peer, like a fake <code>authorName</code> or <code>mine: true</code>, would flow into the app.
</details>

---

## Stop 6A · The network, part 1: finding peers and opening channels (`backend/swarm.js`)

**What it's for.** Everything to do with other phones: finding them, opening a channel per room, tracking who's there, sending and receiving. This is the heart of M1.

Two libraries do the heavy lifting:

- **Hyperswarm** finds peers on the public DHT by topic, punches through home routers, and gives **one encrypted connection per peer**, even if you share many rooms.
- **Protomux** splits that one connection into **channels**. We open one channel per shared room, with the channel ID set to the room's topic.

```
One connection between Alice and Bob
├── channel "swarmchat/v1", id = topic of room A   ← HELLO, then CHATs
└── channel "swarmchat/v1", id = topic of room B   ← HELLO, then CHATs
```

### Starting the swarm

```js
constructor({ keyPair, name, bootstrap, emit }) {
  this._publicKey = b4a.toString(keyPair.publicKey, 'hex')
  this._name = name
  this._emit = emit
  // roomId → { room, peers: Map<peerKey, { channel, chat, name }> }
  this._rooms = new Map()

  this._swarm = new Hyperswarm({ keyPair, bootstrap })
  this._swarm.on('connection', (socket) => this._onConnection(socket))
}
```

> **The most important line in M1:** `new Hyperswarm({ keyPair })` with **your identity key pair**. Every connection is encrypted with the Noise protocol, and its handshake *proves* the other side owns their key. Because the network key *is* the identity key, `socket.remotePublicKey` is the other person's verified ID. No login, no password, no server (D14).

`bootstrap` is normally empty (meaning the public DHT). Tests pass a small local DHT on `127.0.0.1`.

### Joining a room's topic

```js
join(room) {
  if (this._rooms.has(room.roomId)) return
  this._rooms.set(room.roomId, { room, peers: new Map() })
  this._emitStatus(room.roomId)

  for (const socket of this._swarm.connections) this._openChannel(socket, room)

  this._swarm.join(room.topic, { server: true, client: true })
}
```

In order:
1. Remember the room with no peers yet, and tell the screen **searching · 0 peers**.
2. If we're **already connected** to someone (from another room), offer this room's channel to them too. They might be in it.
3. Tell Hyperswarm to **announce** us on the DHT under this topic (`server`) and **look up** others (`client`). Both, so whoever joins second finds whoever joined first. It isn't awaited: peers arrive later as `'connection'` events.

### A new connection arrives

```js
_onConnection(socket) {
  socket.on('error', noop)

  const mux = Protomux.from(socket)
  mux.pair({ protocol: PROTOCOL }, (id) => {
    const entry = this._rooms.get(b4a.toString(id, 'hex'))
    if (entry) this._openChannel(socket, entry.room)
  })

  for (const { room } of this._rooms.values()) this._openChannel(socket, room)
}
```

- `socket.on('error', noop)`: connection resets are normal (Wi-Fi changes, someone quits). Without a listener, an error would **crash the whole worklet**. Hyperswarm reconnects by itself.
- **Offer:** open a channel for every room we're in.
- **Answer:** the `pair` handler runs when the *peer* offers a channel we haven't opened. If it's for a room we're in, we open ours and they match.

> **Why the `pair` handler exists (a real bug from Phase 2).** We first assumed Protomux keeps an unanswered offer waiting until the other side opens the same channel. It doesn't: **it rejects it straight away.** So if Bob joined a second room *after* he and Alice were already connected, his offer was rejected and they never met in that room. The `pair` handler answers late offers. Offers for rooms we're *not* in are still rejected, so **people only meet in rooms they share** (D13).

### Opening one room's channel

```js
_openChannel(socket, room) {
  const mux = Protomux.from(socket) // reuses the muxer if this socket already has one
  const peerKey = b4a.toString(socket.remotePublicKey, 'hex')

  const channel = mux.createChannel({
    protocol: PROTOCOL,
    id: room.topic,
    handshake: helloEncoding,
    onopen: (hello) => this._onPeerOpen(room.roomId, peerKey, channel, hello),
    onclose: () => this._onPeerClose(room.roomId, peerKey, channel)
  })
  if (!channel) return // already open or offered on this connection

  const chat = channel.addMessage({
    encoding: chatEncoding,
    onmessage: (msg) => this._onChat(room.roomId, peerKey, msg)
  })
  channel.userData = { chat }

  channel.open(makeHello(this._name))
}
```

- `peerKey` comes from the **connection**, never from anything the peer says.
- `createChannel` returns `null` if this room's channel already exists on this connection, for example when the `pair` handler already opened it. So calling it twice is safe.
- `handshake: helloEncoding` + `channel.open(makeHello(...))`: **our HELLO travels as part of opening the channel.** When the other side's `onopen(hello)` runs, it already has our name, so there's never a "connected but nameless" peer (D12).
- `addMessage` registers message type **slot 0: CHAT**. Both sides must register types in the same order, so new types (like TYPING later) are only ever added at the end.

### Check yourself

<details><summary>1. Alice and Bob share three rooms. How many connections and how many channels?</summary>

One connection, three channels (one per room).
</details>

<details><summary>2. Where does <code>peerKey</code> come from, and why does it matter?</summary>

From <code>socket.remotePublicKey</code>, which the encrypted handshake proved. A peer can't fake it, so it's safe to use as their identity.
</details>

<details><summary>3. Why <code>server: true</code> <em>and</em> <code>client: true</code>?</summary>

Server announces you so others can find you; client looks others up. With both, it doesn't matter who joined first.
</details>

---

## Stop 6B · The network, part 2: peers, messages, status (`backend/swarm.js`)

### A peer's channel opens

```js
_onPeerOpen(roomId, peerKey, channel, hello) {
  const entry = this._rooms.get(roomId)
  if (!entry) return channel.close()

  const peer = parseHello(hello)
  if (!peer) {
    this._emit('ERROR', { code: 'BAD_PEER_MESSAGE', message: 'A peer sent an invalid HELLO', roomId })
    return channel.close()
  }

  const alreadyHere = entry.peers.has(peerKey)
  entry.peers.set(peerKey, { channel, chat: channel.userData.chat, name: peer.name })
  if (alreadyHere) return

  this._emit('PEER_JOINED', { roomId, peerKey, name: peer.name })
  this._emitStatus(roomId)
}
```

- A bad HELLO closes the channel: we don't know who they are.
- Save the peer: their **channel**, the **chat** sender for that channel, and their **name**.
- **Reconnects:** a new channel can open before the old one has closed. We keep the newest one but don't announce the same person twice.
- Then tell the screen: **PEER_JOINED**, and the status becomes **connected · 1 peer**.

### A peer's channel closes

```js
_onPeerClose(roomId, peerKey, channel) {
  const entry = this._rooms.get(roomId)
  if (!entry) return
  const current = entry.peers.get(peerKey)
  if (!current || current.channel !== channel) return

  entry.peers.delete(peerKey)
  this._emit('PEER_LEFT', { roomId, peerKey })
  this._emitStatus(roomId)
}
```

`current.channel !== channel` ignores an **old** channel closing after a newer one replaced it. Without that check, a reconnect would wrongly show the peer leaving.

### Sending a message

```js
send(roomId, { id, text, ts, seq }) {
  const entry = this._rooms.get(roomId)
  if (!entry) throw new Error('unknown room')

  for (const peer of entry.peers.values()) peer.chat.send({ id, text, ts, seq })

  this._emit('MESSAGE', {
    roomId,
    message: { id, roomId, authorKey: this._publicKey, authorName: this._name, text, ts, seq, mine: true }
  })
}
```

- Send the CHAT to **every peer in that room** over their channel. Peers who are offline right now miss it; saved history comes in M3.
- Then **echo it to our own screen** as a MESSAGE with `mine: true`. The screen has a single path for all messages, yours and theirs (D17).

### Receiving a message

```js
_onChat(roomId, peerKey, msg) {
  const entry = this._rooms.get(roomId)
  const peer = entry && entry.peers.get(peerKey)
  if (!peer) return

  const chat = parseChat(msg)
  if (!chat) {
    this._emit('ERROR', { code: 'BAD_PEER_MESSAGE', message: 'A peer sent an invalid message', roomId })
    return
  }

  this._emit('MESSAGE', {
    roomId,
    message: { ...chat, roomId, authorKey: peerKey, authorName: peer.name, mine: false }
  })
}
```

- **Check it** with `parseChat`. A bad message is dropped and reported, but the connection **stays up**: one bad message shouldn't cut a peer off.
- **Add the author ourselves**: `authorKey` from the connection, `authorName` from their HELLO. The message itself never carries an author, so **nobody can post in someone else's name** (D16).

### Status

```js
_emitStatus(roomId) {
  const peers = this._rooms.get(roomId).peers.size
  this._emit('ROOM_STATUS', { roomId, status: peers > 0 ? 'connected' : 'searching', peers })
}
```

That's the 🟢 / 🟡 line on screen.

### Check yourself

<details><summary>1. Bob sends <code>{ text: "hi", authorName: "Alice" }</code>. What does Alice's screen show as the author?</summary>

"Bob". <code>parseChat</code> drops the extra field, and <code>_onChat</code> sets the author from Bob's connection and HELLO.
</details>

<details><summary>2. Why echo your own message back as an event instead of adding it to the screen directly?</summary>

So the screen has one path for every message. Its state only ever comes from worklet events, which is the same model M2's Redux-Saga will use.
</details>

<details><summary>3. A peer sends one invalid CHAT. Is the peer disconnected?</summary>

No. The message is dropped and an ERROR event is sent, but the channel stays open. The rogue-peer test checks that a valid message still gets through afterwards.
</details>

---

## Stop 7 · Events become screen state: `src/dev/useDevChat.ts`

**What it's for.** A React hook that boots the worklet, creates your identity, listens to every event, and keeps a per-room view the screen can draw. It's throwaway: M2 replaces it with Redux-Saga, using the same idea.

### Startup order

```ts
const booted = await bootWorklet();
client.current = booted.client;

// Subscribe BEFORE any command, so no event is missed.
unsubscribe = booted.client.onEvent((event) => {
  ...
  dispatch({ event, at });
});

const identity = await initOnce(booted.client);
```

Order matters: **subscribe first, then INIT.** INIT starts the network, and events can follow immediately.

### Identity, once

```ts
function initOnce(client: RpcClient): Promise<Identity> {
  if (!g.__swarmchatIdentity) {
    g.__swarmchatIdentity = (async () => {
      const seed = toHex(Crypto.getRandomBytes(32));
      const name = defaultName();
      const { publicKey } = await client.request('INIT', { seed, name });
      ...
```

A fresh random seed and a name like `iPhone-417` each launch (saved for good in M3). It's on `globalThis` for the same Fast Refresh reason as Stop 1.

### The reducer: events in, state out

```ts
function roomsReducer(rooms: Rooms, { event, at }: { event: AnyEvent; at: number }): Rooms {
  ...
  switch (event.name) {
    case 'ROOM_STATUS':
      return { ...rooms, [roomId]: { ...room, status: event.payload.status } };
    case 'PEER_JOINED': ...
    case 'PEER_LEFT': ...
    case 'MESSAGE': {
      const { message } = event.payload;
      if (room.messages.some((m) => m.id === message.id)) return rooms;
      const messages = [...room.messages, { ...message, receivedAt: at }];
      return { ...rooms, [roomId]: { ...room, messages } };
    }
  }
}
```

A **pure function**: given the current state and one event, return the new state. No network, no side effects, which makes it easy to reason about and to test. It's exactly what a Redux reducer is, which is why M2 can lift the idea straight across.

- **Duplicates are ignored** by message `id`.
- `receivedAt` is when *we* got it. `receivedAt - ts` is the delivery time shown under messages. That's the receiver's clock minus the sender's, so between two real phones it's approximate.

### Errors become text, not crashes

```ts
const run = useCallback(async <T>(fn: (c: RpcClient) => Promise<T>) => {
  ...
  try {
    setLastError(null);
    return await fn(client.current);
  } catch (err) {
    setLastError(errorText(err));
    return undefined;
  }
}, []);
```

Every command goes through `run`. A rejected command, like a bad invite code, becomes the red line on screen instead of an unhandled error.

### Check yourself

<details><summary>1. Why subscribe to events before sending INIT?</summary>

INIT starts the network and can trigger events straight away. Subscribing after could miss them.
</details>

<details><summary>2. Why can the delivery time be a little off between two phones?</summary>

It's the receiver's clock minus the sender's clock. Two phones' clocks can differ by a few milliseconds.
</details>

---

## Stop 8 · The screen: `src/app/index.tsx`

**What it's for.** A plain, throwaway test screen: no design work, just enough to prove the P2P layer between two devices.

It has three states: **booting** (spinner), **error** (red text), and **ready**. Ready shows:

| Part | Shows / does |
|---|---|
| Title + identity card | Your name, public key, Boot and INIT times |
| Before joining | **Create room**, or paste a code and **Join** |
| After joining | The invite code with **Share**, 🟢/🟡 status, the peer list |
| Red line | `lastError` from Stop 7 |
| Message list | `FlatList` of messages: author (or "me"), time, delivery ms |
| Bottom row | Message box and **Send** |

Two details worth knowing:

```tsx
useEffect(() => {
  if (ready && join && joinedFromLink.current !== join) {
    joinedFromLink.current = join;
    onJoin(join);
  }
}, [ready, join]);
```

The dev link `swarmchat://?join=<code>` joins a room automatically once the identity is ready. That's how the iOS simulator was tested without typing.

```tsx
<SafeAreaView style={styles.screen}>
  <Text style={[styles.title, text]}>Swarmchat</Text>
```

The system header is hidden and the screen draws its own title, padded on every edge. From iOS 26 the system navigation bar is see-through and the top card ended up under it. That was found on your iPhone, not on the simulator.

Every element has a `testID` (`create-room`, `invite-code`, `message-0-mine`...), ready for UI automation later.

---

## Stop 9 · Seeing it all happen: the tests

**Files:** `test/backend/helpers.mjs`, `test/backend/two-peers.test.mjs` (and four smaller test files)

**What it's for.** 35 tests run the **real worklet code** in Node and talk to it exactly as the app does. Reading them is the fastest way to see each feature step by step.

### The helper

```js
export function connect({ bootstrap = [] } = {}) {
  const [workletSide, appSide] = duplexPair();
  const backend = createBackend(workletSide, { bootstrap });
  ...
  const client = new RPC(appSide, (req) => { /* collect events */ });
```

An in-memory pipe stands in for the worklet's IPC. Each test "phone" is a real backend with `call(command)` and `waitFor(event)`.

### A local DHT

```js
before(async () => {
  testnet = await createTestnet(3);
});
```

A tiny DHT of three nodes on `127.0.0.1`. Tests **never use the public DHT**, so they need no internet, take about a second, and can't be flaky because of the network (D15).

### A test reads like a story

```js
test('create + join: both sides see each other with name and public key', async () => {
  const alice = await peer('a2'.repeat(32), 'Alice');
  const bob = await peer('b2'.repeat(32), 'Bob');
  const { roomId, inviteCode } = await alice.call('CREATE_ROOM', { name: 'Team' });
  await bob.call('JOIN_ROOM', { inviteCode });

  const [seenByAlice, seenByBob] = await Promise.all([
    alice.waitFor('PEER_JOINED', (p) => p.roomId === roomId),
    bob.waitFor('PEER_JOINED', (p) => p.roomId === roomId),
  ]);
  assert.deepEqual(seenByAlice, { roomId, peerKey: bob.publicKey, name: 'Bob' });
```

Note the last line: the `peerKey` Alice sees **is Bob's identity key**. That's the D14 idea from Stop 6A, proven by a test.

### The rogue peer

The last test builds a fake peer by hand with Hyperswarm and Protomux. It speaks `swarmchat/v1` but sends junk:

```js
chat.send({ id: 'nope', text: '', ts: -1, seq: 'x' });
const error = await alice.waitFor('ERROR', (p) => p.code === 'BAD_PEER_MESSAGE');

chat.send({ id: 'cd'.repeat(16), text: 'sorry', ts: Date.now(), seq: 0 });
const ok = await alice.waitFor('MESSAGE', (p) => p.message.text === 'sorry');
```

Junk → ERROR, and the **same connection still works** for a valid message afterwards.

### All 35 tests at a glance

| File | Tests | Covers |
|---|---|---|
| `init.test.mjs` | 5 | Keys from a seed, bad input, INIT twice, unknown commands |
| `rooms.test.mjs` | 11 | Invite codes, create/join rules, errors |
| `protocol.test.mjs` | 6 | HELLO and CHAT checks, the text rule |
| `messages.test.mjs` | 4 | SEND_MESSAGE rules, own messages echo back |
| `two-peers.test.mjs` | 9 | Real peers: join/leave, 3 peers, shared rooms only, messages both ways, order, rogue peer |

---

## Putting it together: one message, file by file

Bob sends "hi" to Alice:

| # | Where | What happens |
|---|---|---|
| 1 | `index.tsx` `onSend` | Bob taps Send |
| 2 | `useDevChat.ts` `sendMessage` → `client.ts` `request` | `SEND_MESSAGE {roomId, text}` → JSON → command 5 over the pipe |
| 3 | `backend/index.js` router | Decodes it and calls the handler |
| 4 | `handlers.js` `SEND_MESSAGE` | Checks the room and text, adds `id`, `ts`, `seq` |
| 5 | `swarm.js` `send` | `peer.chat.send(...)` to each peer in the room; echoes `MESSAGE mine:true` to Bob's screen |
| 6 | Hyperswarm + Protomux | Encrypted bytes over UDP, on the room's channel |
| 7 | Alice's `swarm.js` `_onChat` | `parseChat` checks it; author = Bob's connection key + HELLO name |
| 8 | Alice's `backend/index.js` `emit` | `MESSAGE` event (102) over the pipe |
| 9 | Alice's `client.ts` → `useDevChat.ts` reducer | Event → state; duplicate check; `receivedAt` |
| 10 | Alice's `index.tsx` | `MessageRow`: "Bob: hi · 9:41 · 7 ms" |

---

## Hands-on exercises

Do these after reading. Each takes about 10 minutes.

1. **Read the tests as a feature list.** Run `npm run test:backend`. Every test name is one feature. Pick three and find the code that makes them pass.
2. **Chat between two terminals.** In one terminal run `npm run peer -- --create`. In a second, run `npm run peer -- <the code>`. Type in both and watch the events print. (This uses the public DHT, so it needs internet.)
3. **Break it on purpose.** In `swarm.js`, comment out the whole `mux.pair(...)` block and run the tests. *"peers only meet in rooms they share; joining later reuses the connection"* should time out. That's the Phase 2 bug from Stop 6A. Put it back.
4. **Change a rule, test first.** Change `TEXT_MAX` to `500` in `protocol.js`. Which tests fail, and why? Update them so they describe the new rule. This is the "walk me through a change" interview question, done for real.
5. **Bonus: trust nothing.** In `protocol.js`, make `parseChat` return `chat` itself instead of the new object. Which test should catch it? (Hint: "extra fields are dropped".)

---

## Words you'll hear

| Word | Meaning here |
|---|---|
| **Worklet** | A separate JavaScript engine (Bare) running inside the app, next to React Native |
| **Topic** | 32 random bytes that *are* a room |
| **DHT** | A public network of nodes that lets peers find each other by topic. It never sees messages |
| **Hole-punching** | Both phones send packets at the same moment so their routers let the traffic in |
| **Noise** | The encryption handshake Hyperswarm uses; it proves each side's public key |
| **Channel** | One room's "lane" inside the single connection between two peers (Protomux) |
| **Handshake (HELLO)** | The data sent while a channel opens: our name and app version |
| **Canonical code** | The one exact invite code our encoder makes for a topic |
| **Event** | A worklet → screen message with no reply |

**Related docs:** [M1 report](../milestones/M1-report.md) · [Decisions](../decisions.md) (D9–D21) · [Architecture](../architecture.md)
