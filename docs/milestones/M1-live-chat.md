# M1 · Live chat — Milestone spec

| | |
|---|---|
| **Status** | ✅ Complete 28 Dec 2026. Two real iPhones chatted over the public DHT (§14). Spec approved 28 Dec 2026 |
| **Report** | [`M1-report.md`](M1-report.md): what was built, how it works, problems and fixes |
| **Spec refs** | [`spec.md` §10, M1](../spec.md): FR-4, FR-6 (paste only), FR-9, FR-10, FR-12, FR-14 (in memory), FR-19 |
| **Carried over from M0** | Android build, CI workflow ([M0 report §7](M0-foundation.md)) |
| **Builds on** | M0: worklet boot, typed RPC, `INIT` → public key |

---

## 1. Goal in one sentence

**Two phones can create or join a room using a code and send text messages to each other live, peer to peer, with no server.**

Messages live in memory only in M1. Saving them to disk (Hypercore) comes in M3.

## 2. Done when (from the spec)

> Two physical devices on the same Wi-Fi exchange messages **both ways within 2 s**, and **peer join/leave events show in the UI**.

Plus the M0 items carried over:
- The app shows the public key on **Android** too.
- **CI is green** on `main`, with lint, typecheck and all tests.

## 3. What's in and what's out

| In M1 | Not in M1 (comes later) |
|---|---|
| Create a room, which gives you an invite code (z-base-32) | QR code and camera scanner (M2) |
| Join by **pasting** a code | Saving messages and history (M3) |
| Peers find each other over Hyperswarm | Saved identity in Keychain/Keystore (M3); a new identity each launch is still expected |
| `HELLO` handshake with display names | Redux / Redux-Saga (M2) |
| Peer joined / peer left events | Typing indicator (M2) |
| Live text messages, both ways | Leave room, room list (M2) |
| Text rules: not empty, max 2,000 characters | Background suspend/resume (M4) |
| Basic room status: searching / connected to N *(see question 3)* | Real chat UI (M2); M1 uses a **throwaway dev screen** |

## 4. How it works (plain language)

```
Phone A                                              Phone B
───────                                              ───────
CREATE_ROOM ──► worklet makes a random 32-byte topic
                invite code = z32(topic)  ──── you copy/paste it ────►  JOIN_ROOM(code)
                                                                        worklet decodes code → topic
swarm.join(topic)  ◄──────── Hyperswarm DHT finds each other ────────►  swarm.join(topic)
        │                                                                      │
        └──────────── one encrypted connection (Noise, holepunched) ───────────┘
                         │
                         └─ Protomux channel "swarmchat/v1", id = topic
                               HELLO   { name, appVersion }     both ways → PEER_JOINED
                               CHAT    { id, text, ts }         live messages → MESSAGE
                               channel closed                   → PEER_LEFT
```

Key ideas:

1. **The topic is the room.** Anyone who has the 32-byte topic can find the others. The invite code is the topic written as text in z-base-32, which is 52 characters with no confusing letters.
2. **Your Hyperswarm key is your identity key.** We pass the identity key pair from `INIT` to Hyperswarm. Then the peer key on every connection is that person's real public key, so there is no separate "who are you" step.
3. **One connection per peer, one channel per room.** Hyperswarm keeps only one connection between two people, even if they share several rooms. Inside it, Protomux opens one channel per room, with the channel id set to the topic. Each side **offers** a channel for every room it has joined, and a `pair` handler **answers** channels the peer offers for rooms we're in. Protomux rejects any other offer, so you only "meet" in rooms you actually share, whoever joined first. *(Updated in Phase 2: the draft assumed Protomux keeps an unmatched offer waiting. It rejects it straight away, so the `pair` handler is needed.)*
4. **HELLO comes first.** `HELLO` is sent as the Protomux **channel handshake**, so it arrives as part of the channel opening. The worklet emits `PEER_JOINED` only once `HELLO` has arrived and been validated, so the UI always has a name to show.
5. **Messages go straight to peers.** Sending pushes a `CHAT` message to every open channel in that room. It also emits `MESSAGE` back to your own UI, so your messages and other people's take the same path. Peers who are offline when you send **miss the message**. That is expected until M3.

## 5. RPC contract changes

`shared/rpc-commands.json` and `src/rpc/contract.ts` already declare these commands and events (from M0). M1 **implements** them; the types do not change.

### Commands implemented

| Command | Request → Response | Rules / errors |
|---|---|---|
| `INIT` (changed) | `{ seed, name }` → `{ publicKey }` | Now also starts Hyperswarm with the identity key pair. Calling it again with the **same** seed returns the same key; a **different** seed is rejected: `INIT: already initialised` |
| `CREATE_ROOM` | `{ name }` → `{ roomId, inviteCode }` | Needs `INIT` first. Name 1–32 characters. `roomId` = topic as hex. Joins the swarm right away |
| `JOIN_ROOM` | `{ inviteCode }` → `{ roomId }` | Code must decode to exactly 32 bytes: `JOIN_ROOM: invalid invite code`. Spaces trimmed, case-insensitive. Joining a room you're already in returns the same `roomId` and does nothing else |
| `SEND_MESSAGE` | `{ roomId, text }` → `{ id, ts }` | Unknown room: `SEND_MESSAGE: unknown room`. Empty or whitespace-only text is rejected, and so is text over 2,000 characters (FR-19) |

Any command before `INIT` (except `INIT`) is rejected with `<COMMAND>: not initialised`. `LEAVE_ROOM`, `LOAD_HISTORY`, `SET_TYPING` and `LIST_ROOMS` still reject with `UNKNOWN_COMMAND`.

### Events emitted

| Event | When |
|---|---|
| `PEER_JOINED { roomId, peerKey, name }` | A peer's `HELLO` arrives on a room channel. Never twice in a row for the same peer: if a reconnect opens a new channel before the old one closes, it is not announced again |
| `PEER_LEFT { roomId, peerKey }` | That room channel closes (peer quit or connection lost) |
| `MESSAGE { roomId, message }` | A peer's `CHAT` arrives, **or** you sent one (`mine: true`) |
| `ROOM_STATUS { roomId, status, peers }` | On join (`searching`, 0) and whenever the peer count changes (`connected`, N, or `searching`, 0) |
| `ERROR { code, message, roomId? }` | A peer sent something invalid (`BAD_PEER_MESSAGE`), or swarm errors |

How the `Message` fields are filled in M1: `id` = 16 random bytes as hex, `ts` = sender's clock, `seq` = the sender's in-memory counter per room (it becomes the real Hypercore index in M3), `authorName` from `HELLO`, and `mine` = sent by this device.

### Wire messages (peer ↔ peer, on the Protomux channel)

| Message | Fields | Validation on receive |
|---|---|---|
| `HELLO` (channel handshake) | `{ name, appVersion }` | name 1–32 characters, appVersion a string up to 32. An invalid HELLO closes the channel and emits `ERROR`. `coreKey` is added in M3 (FR-10). The room is the channel id, so no `roomTopic` field is needed |
| `CHAT` | `{ id, text, ts, seq }` | Same text rules as sending; id is a 32-character hex string; ts and seq are numbers |

Encoded as JSON via `compact-encoding`, which keeps them readable while debugging and consistent with the RPC (architecture §13 Q4). Invalid messages are **dropped** and reported with `ERROR`; they never crash the worklet.

## 6. Code layout

| File | Change |
|---|---|
| `backend/index.js` | Split into `createBackend(ipc, opts)` and the default `start({ ipc })`. `opts.bootstrap` lets tests use a local DHT. Adds an `emit(event, payload)` helper and `close()` |
| `backend/handlers.js` | Adds `CREATE_ROOM`, `JOIN_ROOM`, `SEND_MESSAGE`; `INIT` starts the swarm |
| `backend/rooms.js` *(new)* | Room registry, invite encode/decode (z32), our `seq` counter per room (messages themselves are not stored until M3) |
| `backend/swarm.js` *(new)* | One Hyperswarm; join topics; on each connection open channels for joined rooms; peer tracking per room |
| `backend/protocol.js` *(new)* | The `swarmchat/v1` channel: `HELLO` and `CHAT` messages and their validation |
| `src/app/index.tsx` | Becomes the **M1 dev screen** (see §8) |
| `test/backend/rooms.test.mjs` *(new)* | Unit tests for rooms and invites |
| `test/backend/two-peers.test.mjs` *(new)* | Two backends talking over a local DHT testnet |
| `.github/workflows/ci.yml` *(new)* | CI on Node 24 |
| `package.json` | Adds `hyperswarm`, `protomux`, `compact-encoding` (deps) and `hyperdht` (dev dep, for the testnet) |
| `docs/` | `decisions.md` (new decisions + versions), `architecture.md` §7 and §10, and the M1 report at the end |

## 7. Phases

Each phase follows the same loop: **build → run all checks → commit → short summary to you → wait for your OK → next phase.** Nothing is pushed without your approval.

### Phase 0 · Finish M0 (Android + CI)
- `npx expo prebuild` for Android, then run on the Pixel 8 Pro emulator (already set up on this Mac).
- GitHub Actions: `npm ci` → lint → typecheck → `test:backend` → `test`, on Node 24.
- **Done when:** the Android emulator shows "Worklet ready" and a public key; CI is green on GitHub.
- Commits: `build(android): …`, `ci: lint, typecheck and tests on Node 24`

### Phase 1 · Rooms and invite codes (FR-4, FR-6 paste)
- `CREATE_ROOM` and `JOIN_ROOM` with z32 codes and validation. **No networking yet.** This phase covers only room state, so it is easy to test.
- **Done when:** tests pass for:
  - create → the code decodes back to the same topic
  - bad codes rejected (wrong length, bad characters, empty)
  - joining twice is a no-op
  - commands before `INIT` are rejected
- Commit: `feat(rooms): create and join rooms with z32 invite codes [FR-4, FR-6]`

### Phase 2 · Swarm, HELLO and peer events (FR-9, FR-10, FR-12)
- Hyperswarm with the identity key pair, the Protomux `swarmchat/v1` channel per room, `HELLO`, `PEER_JOINED`, `PEER_LEFT`, `ROOM_STATUS`.
- Re-run `npx expo prebuild` (Hyperswarm brings native addons: `udx-native`, `sodium-native`).
- **Done when:** a two-peer test on a local `hyperdht` testnet passes:
  - A creates, B joins: both get `PEER_JOINED` with the other's **name** and **public key**
  - B shuts down: A gets `PEER_LEFT`
  - a peer that's in another room does **not** appear in this one
- Commit: `feat(swarm): peer discovery and HELLO handshake [FR-9, FR-10, FR-12]`

### Phase 3 · Live messages (FR-14 in memory, FR-19)
- `SEND_MESSAGE` → `CHAT` to peers → `MESSAGE` events on both sides.
- **Done when:** the two-peer tests pass for:
  - A → B and B → A, with the right `authorName`, `mine` and `seq`
  - empty and too-long text rejected
  - unknown room rejected
  - a malformed `CHAT` from a peer is dropped and gives `ERROR`, and the worklet keeps running
- Commit: `feat(chat): live messages between peers [FR-14, FR-19]`

### Phase 4 · Dev screen and two-device test
- Replace the M0 smoke screen with the M1 dev screen (§8), prebuild, run on iOS and Android.
- Run the real-world test (§9) and record the delivery time.
- Write `docs/milestones/M1-live-chat.md` → turned into the **M1 report** (same style as M0).
- **Done when:** the spec's "Done when" (§2) is met and recorded.
- Commits: `feat(app): M1 dev chat screen`, `docs: M1 milestone report`

## 8. The M1 dev screen (throwaway)

One plain screen to prove the P2P layer works. M2 replaces it with real screens, Redux-Saga and FlashList.

```
┌──────────────────────────────┐
│ Name  [ Pixel            ]   │   ← prefilled with the platform name
│ Key   a3f9…c21  · Boot 124ms │
│──────────────────────────────│
│ [ Create room ]              │
│ Code: ybndrfg8ejkmcpqx…  ⎘   │   ← selectable text + Share button
│ [ paste code…    ] [ Join ]  │
│──────────────────────────────│
│ ● connected · 1 peer         │
│ Peers: iPhone (7c1e…)        │
│──────────────────────────────│
│ iPhone: hello 👋     12:01   │
│ me: hi back           12:01  │
│ [ message…        ] [ Send ] │
└──────────────────────────────┘
```

*As built:* there is no name field. The app starts straight away with a generated name such as `iPhone-417` or `Android-052`, which saves taps while testing; real onboarding with a chosen name is M2 (FR-3). A dev link `swarmchat://?join=<invite code>` joins a room without typing, which makes simulator testing possible (`xcrun simctl openurl booted "swarmchat://?join=…"`).

- State is kept in `useReducer` (events → per-room view) plus `client.onEvent`. No Redux until M2.
- The code is shown as selectable text and can be sent with React Native's built-in `Share`, so no new clipboard dependency is needed.
- Only one room at a time on this screen (the backend supports several).
- testIDs on key elements, for later end-to-end tests.

## 9. Real-world test plan (Phase 4)

| Step | Expected |
|---|---|
| 1. Open the app on device A and device B | Both show their own key |
| 2. A: Create room, share the code to B | A shows "searching · 0 peers" |
| 3. B: paste code, Join | Within a few seconds both show "connected · 1 peer" and the other's name |
| 4. A sends "hello", B sends "hi" | Each message appears on the other device in **under 2 s** |
| 5. Close the app on B | A shows "B left" and "searching · 0 peers" |
| 6. Reopen B, join again | B reappears on A (with a new key, which is expected until M3) |

Timing is measured as the gap between the sender's `ts` and the receiver's arrival time, shown in dev logs. Both clocks must be roughly in sync, which phones on network time are.

## 10. Known limits in M1 (by design)

- **No history:** messages are lost when the app closes, and peers who are offline miss messages. Fixed in M3.
- **New identity each launch:** fixed in M3 (secure store).
- **Room name is local only:** the joiner sees "Room ybnd…" instead of the creator's name. Sharing the room name is part of M2/M3 room metadata.
- **The code is the key:** anyone who gets the invite code can join, and DHT nodes see the topic when it is announced. This is acceptable for a demo and noted in the README. Hardening it (announcing a derived discovery key plus a capability check) is a possible stretch item.
- **Mobile data:** holepunching through some carrier NATs can fail. We test on Wi-Fi first, as the spec's risk table says.

## 11. Risks for this milestone

| Risk | Plan |
|---|---|
| Native addons (`udx-native`, `sodium-native`) don't link in the worklet | Check the expo-bare-kit / bare-kit docs before Phase 2; prebuild early and fix linking before writing much code |
| The identity key format isn't accepted by Hyperswarm | Both use Ed25519 from libsodium; verify in the Phase 2 test first thing |
| The DHT testnet is flaky in CI | Use a local testnet only (no public DHT in tests), with timeouts and clean teardown |
| Android build issues (NDK, Gradle) | Phase 0 runs first, so problems show up before any P2P work |

## 12. Questions for you before I start

1. **Devices for the final test.** What do you have: two real phones (which models), or one phone and one simulator/emulator? *Recommendation:* one real iPhone or Android phone plus a simulator on the same Wi-Fi is fine for M1. Two real phones are needed for the final M5 demo.
2. **Review rhythm.** Do you want me to stop after **each phase** for your review, or run Phases 1–3 together (they're all backend + tests) and stop before Phase 4? *Recommendation:* stop after each phase, since you want to understand every step.
3. **`ROOM_STATUS` in M1.** It's officially part of M4 (NFR-5), but a basic version is a few lines and makes the dev screen much clearer. Include it? *Recommendation:* yes.
4. **Architecture questions (architecture.md §13).** Unless you say otherwise, I'll go with the recommendations: V8 engine, keep bare-rpc direct, JSON payloads, and per-user cores (with Autobase as a stretch goal). *(Later in Phase 4, iOS moved to JavaScriptCore so the app could be signed for real phones; Android stays on V8. See D21.)*
5. **Node 24.** Everything works with the `npx -p node@24` prefix, but installing it (`brew install node@24`) makes your own terminal commands simpler. Optional.

---

## 13. Progress log

| Phase | Status | Notes |
|---|---|---|
| 0 · Android + CI | ✅ Done | Pixel 8 Pro emulator (API 35): "Worklet ready", boot 95 ms, INIT 8 ms. `android/bare-kit-addons` is generated by expo-bare-kit for native addons. CI workflow added (D9); first run green in 30 s ([run](https://github.com/chathurasakun/swarmchat/actions/runs/52244665073)). Actions bumped to v7 after a Node 20 deprecation warning |
| 1 · Rooms + invites | ✅ Done | `backend/rooms.js` (registry + z32 codes), `CREATE_ROOM` / `JOIN_ROOM` in `handlers.js`, re-`INIT` rule. Tests 4 → 16. Only canonical codes accepted (D11). Prettier check added to CI (D10) |
| 2 · Swarm + HELLO | ✅ Done | `backend/swarm.js` (Hyperswarm + Protomux, peer tracking), `backend/protocol.js` (HELLO). Tests 16 → 24, including 5 two-peer/three-peer tests on a local testnet (~1.2 s, stable 5/5 runs). Found that Protomux rejects unmatched channel offers → added `pair` handler (D13). Native addons (`sodium-native` 5.3.0, `udx-native` 1.22.3) link and load on iOS and Android. iOS boot 172 ms / INIT 9 ms; Android boot 260 ms / INIT 81 ms (INIT now starts the DHT) |
| 3 · Live messages | ✅ Done | `SEND_MESSAGE`; `CHAT` as Protomux message slot 0; `MESSAGE` events on both sides (own messages echo back with `mine: true`). Author = the connection's verified key, never a field the peer sends (D16). Bad `CHAT` → `ERROR`, connection kept. Tests 24 → 35, incl. both directions, order of 20 messages, room isolation and a hand-made rogue peer |
| 4 · Dev screen + devices | ✅ Done | Dev screen (`src/app/index.tsx` + `src/dev/useDevChat.ts`), `npm run peer` terminal peer (`scripts/peer.js`), dev link `swarmchat://?join=<code>`. Worklet and identity survive Fast Refresh (D18). Real phones: iOS worklet on JavaScriptCore (D21), safe-area and iOS 26+ header fixes, two-iPhone test passed. Results in §14 |

---

## 14. M1 results (Phase 4)

### What was tested, and how

There is no iOS UI automation on this Mac, and the Android emulator can't be fully scripted, so testing combined three peers:

- the **app on the iPhone 16 Pro simulator** (iOS 18)
- the **app on the Pixel 8 Pro emulator** (Android 15)
- **`npm run peer`**, a terminal peer that runs the same `backend/` code in Node on the Mac

All of them used the **public DHT**, the same network real phones use.

| Test | Result |
|---|---|
| iOS app joins a room created by the terminal peer (dev link) | ✅ connected in ~2 s after joining; both show each other's name |
| Terminal → iOS app message | ✅ shown on iPhone, **8 ms** |
| iOS app → terminal message | ✅ received in terminal, **5 ms** |
| Terminal quits → iOS app | ✅ peer list empties, status back to "searching · 0 peers" |
| Android app joins a room created by the terminal peer (pasted code) | ✅ connected in ~14 s |
| Android app joins the **iOS app's** room | ✅ connected in **5 s**; Android lists `iPhone-241` |
| Android app sends / receives in the UI | ⚠️ not verified: scripted typing on the emulator kept sending the app to the background (my automation, not an app crash; logcat shows a Home action, no crash). Needs a real tap test |
| Delivery under 2 s | ✅ 5–8 ms on the same machine |
| Peer join / leave in the UI | ✅ |

Screens were checked from simulator/emulator screenshots.

### Problems found and fixed

1. **Second worklet after Fast Refresh (dev only).** Editing a file made Metro hot-reload. Fast Refresh re-ran `bootWorklet()`, whose "already started" flag lived in a module variable that got reset, so a **second worklet** started with a new identity. The first one kept running unseen and stayed in the room. Fix: keep the worklet and the identity on `globalThis` so hot reloads reuse them (D18).
2. **Terminal peer quit before sending** when its input came from a pipe. It now waits for pending sends.

### Found but not a code problem

- **The Android emulator can only connect out, not in.** When the emulator *created* the room, nobody could reach it, even from the same Mac. When it *joined*, it connected every time. The emulator sits behind its own extra NAT (QEMU user-mode networking), which blocks incoming hole-punching. Real phones on Wi-Fi don't have this layer (D19). So when testing with an emulator, **create the room on the other device**.
- In dev builds, typing into the iOS simulator while no text box has focus triggers React Native's dev shortcuts (`r` reloads, `d` opens the dev menu).

### Startup (debug builds, single samples)

| Device | Boot | INIT |
|---|---|---|
| iPhone 16 Pro simulator | 87–172 ms | 5–9 ms |
| Pixel 8 Pro emulator | 260 ms | 81 ms |

### Two real phones ✅

iPhone 16 Pro ↔ iPhone 15 (iOS 27, Release builds) on the same Wi-Fi network (a phone's hotspot): connected and messages went both ways. Details, plus the first failed attempt, in [`M1-report.md`](M1-report.md) §3 and §6. A home-router test and a different-networks test are still open (report §7).

Steps used:

1. Install a Release build on each phone (`npx expo run:ios --device --configuration Release`; Android: `--variant release`).
2. Phone A: **Create room**, then **Share** the code to phone B (Messages, Notes, etc.).
3. Phone B: paste it, tap **Join**. Within a few seconds both should show **connected · 1 peer** and each other's name.
4. Send a message each way. The grey line under each message shows the delivery time; it should be well under 2,000 ms.
5. Close the app on one phone. The other should show the peer gone and **searching · 0 peers**.

Only one phone? Use it with `npm run peer -- --create` on your Mac (same Wi-Fi) and join from the phone.
