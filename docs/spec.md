# Swarmchat: P2P chat demo — Product & Technical Spec

| | |
|---|---|
| **Status** | v0.2 (26 Dec 2026). Updated after checking upstream docs; see `decisions.md` |
| **Owner** | Chathura Ellawala |
| **Purpose** | Open-source demo and learning project for running a P2P core in a Bare worklet inside a React Native app |
| **Build method** | Agentic engineering with Claude Code, milestone by milestone (see §11) |

---

## 1. Why this exists

Swarmchat shows, in one small and well-documented app, how to build a serverless mobile chat where **the P2P core runs on the device in a Bare worklet** and React Native only renders the UI. It covers the full mobile picture: Expo, Redux-Saga for event streams, native capabilities, background behaviour, performance and tests.

**Success means:** a public GitHub repo with a working app on two real devices, a demo GIF, a clear README explaining the design decisions, and passing CI. Every part should be simple enough to explain line by line.

## 2. Goals and non-goals

### Goals
- G1. Two or more devices chat in real time with **no server**, using Hyperswarm for discovery and encrypted connections.
- G2. Run all P2P logic inside a **Bare worklet** via `react-native-bare-kit`, talking to React Native over IPC with `bare-rpc`.
- G3. Manage UI state with **Redux Toolkit + Redux-Saga**, using `eventChannel` for worklet event streams.
- G4. Built with **Expo** (dev build, TypeScript, Expo Router).
- G5. Message history survives app restarts (Hypercore persistence).
- G6. Mobile-grade behaviour: QR invites, background pause/resume, smooth long chats.
- G7. Tests, CI and a README good enough for someone else to learn from.

### Non-goals (do NOT build)
- Push notifications (needs a server; mention in README as future work).
- Voice or video calls.
- Accounts, a backend, or any cloud service.
- Web or desktop clients.
- Production-grade security audit. It is a demo; the README says so.
- Copying any existing app's name, branding, UI or visual design. Swarmchat must look and feel original.

## 3. Users and core flows

Single user type: a person with the app on a phone who wants to chat with someone nearby or remote.

1. **First launch** → enter display name → identity is created on the device → Rooms screen.
2. **Create room** → room gets a random 32-byte topic → app shows an invite as a QR code and a copyable text code.
3. **Join room** → scan the QR code with the camera, or paste the code → room opens → peers connect.
4. **Chat** → send and receive messages, see who is online and who is typing.
5. **Restart app** → rooms and message history are still there; the app rejoins rooms automatically.
6. **Background / foreground** → networking pauses in the background and resumes on return.

## 4. Functional requirements

Each requirement has an ID so milestones, commits and tests can reference it.

### Identity
- **FR-1** On first launch, generate a 32-byte random seed and store it in `expo-secure-store` (Keychain on iOS, Keystore-backed storage on Android).
- **FR-2** Pass the seed to the worklet at start. The worklet derives an Ed25519 keypair from it with `hypercore-crypto`. The secret key never travels back to the JS/UI side.
- **FR-3** User sets a display name (1–32 chars). It is stored locally and sent to peers on connect.

### Rooms
- **FR-4** Create room: worklet generates a random 32-byte topic. The invite code is the topic encoded as z-base-32.
- **FR-5** Show the invite as a QR code and as copyable text.
- **FR-6** Join room by scanning a QR code (`expo-camera`) or pasting a code. Invalid codes show a clear error.
- **FR-7** Room list shows each room's name (set by creator, editable locally), last message preview and online peer count.
- **FR-8** Leave room: stop announcing on the topic and close its connections. Local history is kept unless the user deletes the room.

### Networking (worklet)
- **FR-9** For each joined room, call `swarm.join(topic)` (client + server mode) and handle `connection` events.
- **FR-10** On each new connection, open a control channel (Protomux, protocol name `swarmchat/v1`) and exchange a `HELLO` message: `{ name, coreKey, roomTopic, appVersion }`.
- **FR-11** Replicate Hypercores over the same connection (`corestore.replicate(conn)`).
- **FR-12** Report peer join and leave events to the UI.

### Messages
- **FR-13** Each user has **one Hypercore per room**, holding only their own messages (single writer). The core is named deterministically from the room topic so it reopens after restart.
- **FR-14** Sending a message appends `{ id, text, ts }` to the user's own core for that room. The author is implied by the core key.
- **FR-15** When a peer's core key arrives in `HELLO`, open that core, replicate it, and stream new entries to the UI.
- **FR-16** The room timeline merges all known cores, sorted by `ts`, then by author key, then by sequence number. Duplicates are removed by `id`.
- **FR-17** On app start or room open, send the UI the last N = 50 messages; load older ones on scroll (pagination).
- **FR-18** Typing indicator: an ephemeral control message on the Protomux channel, not stored in Hypercore. It expires after 5 s.
- **FR-19** Message text limit: 2,000 characters. Reject empty messages.

### App lifecycle
- **FR-20** Forward `AppState` changes to `Worklet.update(state)`. On `suspend` the worklet leaves swarm topics; on `resume` it rejoins and refreshes peer state.
- **FR-21** On cold start, rejoin all rooms that were joined before.

### Stretch (only after M5 is done)
- **ST-1** Biometric unlock (`expo-local-authentication`) before showing rooms.
- **ST-2** Identity backup: show the seed as recovery words (BIP-39) and restore on another device.
- **ST-3** Multi-writer room log with Autobase instead of merging per-user cores.
- **ST-4** Image sharing via Hyperblobs.
- **ST-5** Detox end-to-end test of the create → join → chat flow.

## 5. Non-functional requirements

- **NFR-1 Performance:** chat list stays smooth with 1,000+ messages (FlashList, memoized rows, stable keys). Measure and record in README.
- **NFR-2 Startup:** log worklet boot time and time-to-first-room in development builds; report numbers in README.
- **NFR-3 Battery and network:** no networking while backgrounded (FR-20). No polling loops.
- **NFR-4 Security:** connections encrypted by Hyperswarm (Noise). Seed only in secure storage. No secrets in the repo or logs.
- **NFR-5 Reliability:** UI shows connection state per room (searching, connected to N peers, offline). Worklet errors surface as UI errors, never silent failures.
- **NFR-6 Code quality:** TypeScript strict mode on the RN side, ESLint + Prettier, no `any` in the RPC contract.
- **NFR-7 Platforms:** iOS 16+ and Android 10+, tested on at least one real device each.

## 6. Architecture

```
┌──────────────── React Native (Expo dev build, TypeScript, Expo Router) ────────────────┐
│ Screens: Onboarding · Rooms · CreateRoom (QR) · JoinRoom (scanner) · Chat · PeersSheet │
│ State:   Redux Toolkit slices + Redux-Saga                                            │
│          workletSaga: eventChannel(worklet events) → put(actions)                     │
│          roomSaga · messageSaga · lifecycleSaga (AppState → suspend/resume)           │
│ Native:  expo-camera · expo-secure-store · FlashList                                  │
└───────────────────────────────────────┬────────────────────────────────────────────────┘
                                        │ IPC (bare-rpc): commands ⇄ events
┌───────────────────────────────────────▼────────────────────────────────────────────────┐
│ Bare worklet (react-native-bare-kit), packed by expo-bare-kit                          │
│  SwarmManager   → one Hyperswarm instance; join/leave topics; connection handling     │
│  RoomManager    → room metadata, per-room Protomux channel, HELLO + typing messages   │
│  MessageStore   → Corestore at app data dir; own core per room; peers' cores          │
│  RpcServer      → maps commands to managers, emits events                             │
└────────────────────────────────────────────────────────────────────────────────────────┘
```

### Key design decisions (explain these in the README)
1. **Worklet owns all P2P state.** The UI is a projection of worklet events. This keeps the JS thread free and the P2P code reusable outside React Native.
2. **Redux-Saga over Thunk** because worklet traffic is a long-lived event stream. `eventChannel` turns it into actions with clean cancellation when the app suspends.
3. **One core per user per room** instead of Autobase for the MVP: simpler, still shows Hypercore replication. Autobase is ST-3.
4. **Typing indicators are ephemeral** and go over Protomux, not into Hypercore, so the log stays clean.

## 7. RPC contract (`src/rpc/contract.ts`, shared by both sides)

Commands (UI → worklet), request/response:

| ID | Command | Request | Response |
|---|---|---|---|
| 1 | `INIT` | `{ seed: hex, name, storagePath }` | `{ publicKey }` |
| 2 | `CREATE_ROOM` | `{ name }` | `{ roomId, inviteCode }` |
| 3 | `JOIN_ROOM` | `{ inviteCode }` | `{ roomId }` |
| 4 | `LEAVE_ROOM` | `{ roomId }` | `{ ok }` |
| 5 | `SEND_MESSAGE` | `{ roomId, text }` | `{ id, ts }` |
| 6 | `LOAD_HISTORY` | `{ roomId, before?: ts, limit }` | `{ messages: Message[] }` |
| 7 | `SET_TYPING` | `{ roomId, typing: boolean }` | `{ ok }` |
| 8 | `LIST_ROOMS` | `{}` | `{ rooms: Room[] }` |

Events (worklet → UI), fire-and-forget:

| ID | Event | Payload |
|---|---|---|
| 100 | `PEER_JOINED` | `{ roomId, peerKey, name }` |
| 101 | `PEER_LEFT` | `{ roomId, peerKey }` |
| 102 | `MESSAGE` | `{ roomId, message: Message }` |
| 103 | `TYPING` | `{ roomId, peerKey, typing }` |
| 104 | `ROOM_STATUS` | `{ roomId, status: 'searching' \| 'connected' \| 'offline', peers: number }` |
| 105 | `ERROR` | `{ code, message, roomId? }` |

```ts
type Message = { id: string; roomId: string; authorKey: string; authorName: string;
                 text: string; ts: number; seq: number; mine: boolean };
type Room = { roomId: string; name: string; inviteCode: string; lastMessage?: Message;
              peers: number; status: 'searching' | 'connected' | 'offline' };
```

Payloads are JSON-encoded for the MVP. Switching to `compact-encoding` is a possible later optimisation; note it in the README.

## 8. Tech stack

| Area | Choice |
|---|---|
| App | Expo (latest SDK at scaffold time), dev build, TypeScript strict, Expo Router |
| State | Redux Toolkit, react-redux, redux-saga |
| Lists | @shopify/flash-list |
| Native | expo-camera, expo-secure-store, (stretch) expo-local-authentication |
| QR | a QR rendering library (e.g. react-native-qrcode-svg) |
| Worklet | react-native-bare-kit, expo-bare-kit (config plugin + bare-stow packing), bare-rpc |
| P2P | hyperswarm, corestore, hypercore, protomux, hypercore-crypto, b4a |
| Tests | Jest, redux-saga-test-plan, @testing-library/react-native, two-peer worklet test (local DHT testnet) |
| Quality | ESLint, Prettier, TypeScript `--noEmit` |
| CI | GitHub Actions: install → lint → typecheck → test |

> **Version rule:** Holepunch packages change quickly. At M0, check each package's current README / the official Bare + Expo starter for exact APIs (worklet start, IPC, suspend/resume, bare-pack flags) and record the versions used in `docs/decisions.md`. Do not rely on remembered APIs.

## 9. Repo layout

```
swarmchat/
  src/
    app/                # Expo Router screens
    components/         # MessageRow, MessageList, PeerAvatar, RoomCard, QRInvite
    store/              # slices/, sagas/, index.ts
    rpc/                # contract.ts (shared IDs + types), client.ts (UI side)
    worklet/            # boot.ts (starts the worker, wires IPC)
  shared/               # rpc-commands.json (IDs used by both runtimes)
  backend/              # Bare worklet code
    index.js            # entry: start({ ipc }) → RPC router
    handlers.js
    swarm-manager.js
    room-manager.js
    message-store.js
  test/
    sagas/              # redux-saga-test-plan tests
    backend/            # two-peer integration test
  docs/
    decisions.md        # ADR-style log of choices + package versions
    demo.gif
  .github/workflows/ci.yml
  CLAUDE.md             # agent rules (see §11)
  README.md
```

## 10. Milestones and acceptance criteria

Each milestone is one agent session (or a few), ends with passing checks, and is committed separately.

### M0 — Scaffold (Day 1)
- Expo TypeScript app with Expo Router, dev build running on iOS simulator and an Android device.
- Worker packed by expo-bare-kit and started from RN.
- `INIT` round trip: UI sends seed + name, worklet returns public key, shown on screen.
- ESLint, Prettier, Jest and CI workflow in place.
- **Done when:** app shows the public key on both platforms; `npm run lint && npm run typecheck && npm test` pass in CI.

### M1 — Swarm + live messages (Day 2) · FR-4, 6 (paste only), 9, 10, 12, 14 (in memory), 19
- Create room, join by pasted code, `HELLO` exchange, live text messages between two devices (not yet persisted).
- **Done when:** two physical devices on the same Wi-Fi exchange messages both ways within 2 s, and peer join/leave events show in the UI.

### M2 — Redux-Saga wiring + rooms UI (Day 3) · FR-3, 5, 6, 7, 18
- Slices for rooms, messages, peers. `workletSaga` with `eventChannel`. Room list, chat screen with FlashList, QR invite and camera scanner, typing indicator.
- **Done when:** create → scan QR on second device → chat works; saga tests cover event → action mapping and send flow.

### M3 — Persistence + history (Day 4) · FR-1, 2, 11, 13, 15, 16, 17, 21
- Seed in secure store, Corestore on disk, per-user cores, replication, merged timeline, pagination, rejoin on cold start.
- **Done when:** after killing and relaunching both apps, full history is shown in the same order on both devices; a peer who was offline receives missed messages on reconnect.

### M4 — Lifecycle + performance (Day 4–5) · FR-20, NFR-1, 2, 3, 5
- Suspend/resume on AppState, room status indicator, boot-time logging, 1,000-message list test.
- **Done when:** no network traffic while backgrounded (checked with logs); scrolling a 1,000-message chat stays smooth on a mid-range Android phone; metrics recorded in README.

### M5 — Polish + publish (Day 5)
- Two-peer backend integration test, README (architecture diagram, decisions, metrics, limitations, how to run), demo GIF, MIT licence, public GitHub repo.
- **Done when:** CI is green, a fresh clone runs by following the README, and the repo is public.

## 11. Rules for the agentic build (copy into `CLAUDE.md`)

1. Work one milestone at a time. Before coding, restate the milestone's FR IDs and "Done when" criteria.
2. Check current package docs before using any Holepunch or Expo API; record versions in `docs/decisions.md`.
3. Keep the RPC contract in `src/rpc/contract.ts` as the single source of truth; change it there first.
4. Run `lint`, `typecheck` and `test` before declaring any task done. Report failures honestly.
5. Small, focused commits that reference FR IDs (e.g. `feat(rooms): QR join flow [FR-5, FR-6]`).
6. No features outside this spec without asking. Stretch items only after M5.
7. Never commit secrets, seeds or keystores. Never log the seed or secret key.
8. The owner must understand every file: add short comments explaining non-obvious P2P logic, and end each milestone with a plain-language summary of what was built and why.

## 12. Risks

| Risk | Mitigation |
|---|---|
| Holepunching fails on mobile carrier NAT | Test on Wi-Fi first; document limitation; show `ROOM_STATUS` clearly |
| bare-kit / Expo version mismatch | Start from the official Bare + Expo starter if one exists; pin versions |
| Worklet debugging is harder than RN | Structured logs forwarded as `ERROR` / debug events; backend logic tested in Node first |
| Scope creep | Non-goals list; stretch only after M5 |
| Time | MVP is M0–M5 only (about 5 focused days) |

## 13. Open decisions

- [x] Project location: `~/Documents/Projects/swarmchat` (GitHub repo name still to confirm).
- [x] App name: Swarmchat.
- [x] Invite encoding: z-base-32.
- [ ] Minimum Expo SDK, decided at M0 after checking bare-kit compatibility.
