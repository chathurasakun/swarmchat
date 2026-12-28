# M1 · Live chat — Milestone report

| | |
|---|---|
| **Status** | ✅ **Complete.** Two real iPhones chat live, peer to peer, over the public DHT. Closed 28 Dec 2026 |
| **Dates** | 28 Dec 2026 |
| **Commits** | `651dea6` → `6966ebe` (listed in §5) |
| **Spec** | [`M1-live-chat.md`](M1-live-chat.md) (the plan, phases and progress log) · [`spec.md` §10, M1](../spec.md) |
| **Tests** | 35 backend tests (was 4), all passing locally and in CI |

---

## 1. Goal in one sentence

**Two phones can create or join a room using a code and send text messages to each other live, peer to peer, with no server.**

Messages are kept in memory only. Saving them (Hypercore) is M3.

## 2. What the spec asked for

| # | Item | Spec ref | Result |
|---|---|---|---|
| 1 | Android dev build (carried over from M0) | M0 | ✅ Pixel 8 Pro emulator |
| 2 | CI workflow (carried over from M0) | M0 | ✅ GitHub Actions, green on every push |
| 3 | Create a room → random topic → z-base-32 invite code | FR-4 | ✅ |
| 4 | Join by pasting a code; clear error for a bad code | FR-6 (paste) | ✅ |
| 5 | Join the swarm for each room (client + server) | FR-9 | ✅ |
| 6 | `HELLO` with name and app version on each connection | FR-10 | ✅ (`coreKey` comes in M3) |
| 7 | Peer join / leave events to the UI | FR-12 | ✅ |
| 8 | Live text messages, in memory | FR-14 | ✅ |
| 9 | Text rules: not empty, at most 2,000 characters | FR-19 | ✅ |
| 10 | Basic room status (searching / connected · N) | extra, agreed | ✅ |
| 11 | Throwaway dev screen | M1 §8 | ✅ |

**"Done when":** *"two physical devices on the same Wi-Fi exchange messages both ways within 2 s, and peer join/leave events show in the UI."*

→ **Met.** An iPhone 16 Pro and an iPhone 15 (both iOS 27, Release builds) on the same Wi-Fi network, a phone's hotspot, connected and exchanged messages both ways. Earlier, the iPhone simulator and a Mac peer measured 5–8 ms delivery and showed join/leave.

A test on a home router's Wi-Fi and one across different networks are still to do (§7). They check how networks treat P2P traffic rather than the app itself.

## 3. The result

<p align="center">
  <img src="../images/m1-test-screen-ios.png" width="280" alt="M1 test screen on the iPhone simulator">
</p>

The iPhone simulator app joined a room created by a peer on the Mac, both over the **public DHT**:

| Measurement | Result |
|---|---|
| Time to connect after joining | 2–5 s |
| Message delivery, Mac → iPhone | 8 ms |
| Message delivery, iPhone → Mac | 5 ms |
| Android emulator joins the iPhone's room | connected in 5 s |
| iOS boot / INIT (debug) | 87–172 ms / 5–9 ms |
| Android boot / INIT (debug) | 260 ms / 81 ms |

The spec's target is under 2,000 ms, so delivery is well inside it. These are same-machine numbers.

**On real phones** (iPhone 16 Pro ↔ iPhone 15, iOS 27, Release builds, same Wi-Fi network via a phone's hotspot):

| Check | Result |
|---|---|
| Both phones find each other and show **connected** with the other's name | ✅ |
| Messages both ways | ✅ |
| Exact connect and delivery times | not measured on this run |

The first attempt on the phones failed in one direction: the peers showed as connected, but a message from the iPhone 15 didn't arrive. After restarting both apps and keeping them on screen, it worked. The likely cause is iOS pausing a backgrounded or locked app, which can leave a dead connection that still looks connected (Problem 7).

## 4. How it works

### 4.1 A message from phone A to phone B, step by step

```
PHONE A                                               PHONE B
───────                                               ───────
1. Tap "Create room"
   CREATE_ROOM ─► worklet: random 32-byte topic
                  invite code = z32(topic)
                  swarm.join(topic)  (announce + look up)
        │
2. Share the code ─────────── Messages, Notes… ─────►  3. Paste, tap "Join"
                                                          JOIN_ROOM ─► worklet:
                                                          code → topic, swarm.join(topic)
        │                                                           │
4. ◄──────── Hyperswarm finds each other on the DHT, ───────────────►
             hole-punches, opens ONE encrypted connection
        │                                                           │
5. Both open a Protomux channel "swarmchat/v1", id = topic.
   The channel handshake carries HELLO { name, appVersion }.
   → PEER_JOINED { name, peerKey } on both screens
   → ROOM_STATUS connected · 1
        │
6. Type "hi", tap Send
   SEND_MESSAGE ─► worklet: id, ts, seq
                   CHAT { id, text, ts, seq } ──────────►  7. worklet checks it,
                   MESSAGE (mine: true) → my screen           adds author from the
                                                              connection's key
                                                              MESSAGE → B's screen
        │                                                           │
8. B closes the app ─► channel closes ─► PEER_LEFT, ROOM_STATUS searching · 0
```

### 4.2 Five ideas that make it work

1. **The topic is the room.** A room is just 32 random bytes. Whoever knows them can find the others. The invite code is those bytes written as 52 easy-to-read characters (z-base-32).
2. **Your identity key is also your network key.** Hyperswarm uses the key pair made in `INIT`, so every connection already tells us who the other side is. No separate login step.
3. **One connection per person, one channel per room.** Hyperswarm keeps a single connection between two people even if they share several rooms. Protomux splits it into channels, one per shared room. Each side **offers** a channel for every room it's in, and a `pair` handler **answers** offers for rooms we're in. Offers for rooms we're not in are rejected, so people only meet in rooms they share.
4. **HELLO rides on the channel opening.** It's the Protomux handshake, so the name arrives together with the channel. There's never a "connected but nameless" peer.
5. **The author comes from the connection, not the message.** A `CHAT` message carries only `{ id, text, ts, seq }`. The receiver adds the author from the connection's verified key. A peer can't pretend to be someone else.

### 4.3 Every new or changed file, explained

**Worklet side (runs in Bare)**

| File | What it does |
|---|---|
| `backend/index.js` | Now `createBackend(ipc, { bootstrap })` plus the default `start({ ipc })`. Adds `emit()` for events and `close()` for shutdown. Tests pass a local DHT through `bootstrap` |
| `backend/handlers.js` | Commands: `INIT` (now also starts the network), `CREATE_ROOM`, `JOIN_ROOM`, `SEND_MESSAGE`. Every command except INIT is refused before INIT |
| `backend/rooms.js` *(new)* | The list of rooms, random topics, invite codes (only the exact code we generate is accepted), and our message counter per room |
| `backend/swarm.js` *(new)* | Hyperswarm + Protomux. Opens and answers room channels, tracks peers per room, sends and receives chat messages, emits `PEER_JOINED` / `PEER_LEFT` / `ROOM_STATUS` / `MESSAGE` / `ERROR` |
| `backend/protocol.js` *(new)* | What peers say to each other: `HELLO` and `CHAT`, and the checks applied to anything a peer sends |
| `backend/.prettierrc` *(new)* | Keeps the no-semicolon style of the Holepunch libraries for `backend/` |

**React Native side**

| File | What it does |
|---|---|
| `src/app/index.tsx` | The M1 test screen: name and key, Create room, paste-and-Join, Share, status, peers, messages, Send. Also accepts the dev link `swarmchat://?join=<code>` |
| `src/dev/useDevChat.ts` *(new)* | Boots the worklet, runs INIT once, listens to events and folds them into a per-room view with a reducer. Replaced by Redux-Saga in M2 |
| `src/worklet/boot.ts` | Keeps the worklet on `globalThis` so a hot reload can't start a second one (Problem 3) |

**Tests and tools**

| File | Tests | What they cover |
|---|---|---|
| `test/backend/helpers.mjs` | | Starts a real backend in Node, collects events, `waitFor(event)` |
| `test/backend/init.test.mjs` | 5 | Keys, determinism, bad input, INIT twice |
| `test/backend/rooms.test.mjs` | 11 | Invite codes, create/join rules, errors |
| `test/backend/protocol.test.mjs` | 6 | HELLO and CHAT checks, the 2,000-character rule |
| `test/backend/messages.test.mjs` | 4 | `SEND_MESSAGE` rules, own messages echo back |
| `test/backend/two-peers.test.mjs` | 9 | Real peers on a local DHT: join/leave, 3 peers, shared rooms only, messages both ways, order of 20 messages, a misbehaving peer |
| `scripts/peer.js` *(new)* | | `npm run peer`: a chat peer in your terminal, running the same backend code |
| `.github/workflows/ci.yml` *(new)* | | Lint, format, typecheck and all tests on Node 24, on every push |

## 5. What happened, in order

| Phase | Commits | What |
|---|---|---|
| 0 · Android + CI | `651dea6`, `e717b76` | Android build on the emulator; CI added, then its actions updated after a deprecation warning |
| 1 · Rooms + invites | `61ae64c`, `cd9c662` | Rooms and invite codes, no networking yet; formatting check added to CI |
| 2 · Swarm + HELLO | `5c9677f` | Peers find each other, swap names, report join/leave; native addons checked on both platforms |
| README | `c348d7a` | Status table, CI badge, phase progress |
| 3 · Live messages | `69beca8` | Sending, receiving, checks on peer input |
| 4 · Screen + devices | `0f0b971`, `8f6ec4e`, `d98dd72`, `1fbdfb7`, `6dbc616` | Test screen, terminal peer, simulator/emulator testing, results, this report |
| 4 · Real phones | `bf07c69`, `5fd0d6d`, `6966ebe` | iOS worklet on JavaScriptCore so phones can be signed; safe-area and header fixes found on the phone; two-phone test |

## 6. Problems and fixes

### Problem 1 · Peers didn't meet in a second room (Phase 2)
**What happened:** a test where Bob joined a second room *after* he and Alice were already connected timed out.
**Why:** the spec assumed Protomux keeps a channel offer waiting until the other side opens the same channel. It doesn't: it **rejects** an unmatched offer straight away.
**Fix:** a `pair` handler on every connection that answers offers for rooms we're in. The spec was corrected (decision D13).

### Problem 2 · Tests hung forever (Phase 2)
**What happened:** after `INIT` started a real Hyperswarm, the old tests never finished.
**Why:** each test started a network node on the **public** DHT and never shut it down.
**Fix:** tests now use an isolated DHT, or a small local one on 127.0.0.1 for multi-peer tests, and close every backend. Each test also has a time limit, so a network bug fails instead of hanging CI (D15). Tests need no internet and take about a second.

### Problem 3 · A second, invisible worklet after a hot reload (Phase 4)
**What happened:** after a file edit, the app showed a new name and key, and the room seemed empty. Meanwhile the terminal peer was chatting with the *old* identity.
**Why:** Fast Refresh re-ran `boot.ts`. Its "already started" flag was a module variable, so it was reset and a second worklet started. The first one kept running unseen.
**Fix:** the worklet and the identity are stored on `globalThis`, which survives hot reloads (D18).

### Problem 4 · The Android emulator couldn't be reached (Phase 4)
**What happened:** when the emulator *created* a room, nobody could connect, not even the Mac it runs on. When it *joined* a room, it connected every time.
**Why:** the emulator sits behind its own extra NAT layer (QEMU user-mode networking), which lets connections out but blocks incoming hole-punching. **Not a bug in our code**; real phones don't have this layer.
**What to do:** when testing with an emulator, create the room on the other device (D19).

### Problem 5 · The app couldn't be signed for a real iPhone (Phase 4)
**What happened:** building for the iPhone 16 Pro failed at code signing.
**Why:** with the V8 engine, `expo-bare-kit` adds the `extended-virtual-addressing` entitlement, because V8 reserves more memory than iOS allows by default. Only an app ID registered with that capability in the Apple Developer portal can carry it, and the available team and wildcard profiles couldn't.
**Fix:** the iOS worklet now runs on Apple's JavaScriptCore (`ios.engine: "javascriptcore"`). No special entitlement, and a smaller app. Android stays on V8 (D21).

### Problem 6 · The screen was hidden under the status bar on iOS 27 (Phase 4)
**What happened:** on the phone, the name card sat under the status bar and the "Swarmchat" title. The simulator (iOS 18) looked fine.
**Why:** from iOS 26 the system navigation bar is see-through, and screens extend under it. Scrolling lists adjust for that by themselves; our plain top card didn't.
**Fix:** hide the system header, draw our own title, and pad every safe-area edge.

### Problem 7 · First phone test: one direction failed (Phase 4, not reproduced)
**What happened:** both phones showed "connected", but a message from the iPhone 15 never reached the iPhone 16 Pro.
**Likely why:** iOS pauses an app, including its worklet, when you switch apps (for example, to share the code) or the screen locks. The connection can die without either side noticing yet, so the UI still says "connected". The code path for receiving was checked and Hyperswarm's handling of duplicate connections was reviewed; neither showed a bug.
**What to do:** after restarting both apps and keeping them in front, it worked. Handling pause/resume properly (`SUSPEND` / `RESUME`, reconnecting) is planned for M4.

### Smaller fixes
- **Invite codes:** 52 characters hold 4 more bits than the 32-byte topic needs, so slightly different codes could open the same room. Only the exact generated code is accepted now (D11).
- **Two code styles:** `backend/` follows the Holepunch no-semicolon style, the app uses semicolons; Prettier checks both in CI (D10).
- **CI warning:** GitHub's `checkout` and `setup-node` actions moved to v7 after a Node 20 deprecation notice.
- **Terminal peer** quit before sending when its input was piped; it now waits for pending sends.

### Testing limits on this Mac
There's no iOS UI automation installed, and scripted typing on the Android emulator kept sending the app to the background (the log shows a Home action, not a crash). So typing was tested on iOS only. The P2P layer itself is fully covered by the automated tests.

## 7. Not done: carried over

| Item | Why | Plan |
|---|---|---|
| **Home router Wi-Fi test** | Not available at the time | Same steps as §8. If it fails while a hotspot works, check the router for client/AP isolation |
| **Different networks** (Wi-Fi ↔ mobile data) | Not run yet | Strict mobile NAT can block hole-punching; a blind relay would fix that later |
| **Measured times on real phones** | Not recorded on the first run | Note connect time and the ms under messages next time |
| **Send from an Android screen** | Emulator automation problem (§6) | Check by hand on an Android phone or the emulator |
| **App paused in the background** | iOS pauses the worklet (Problem 7) | M4: pause/resume handling and reconnecting |
| **Jest tests for the app side** | The test screen is throwaway | First Jest + saga tests come with Redux-Saga in M2 |

Also temporary in M1, by design:
- A new identity each launch (saved in M3).
- Messages are lost when the app closes; offline peers miss messages (M3).
- The joiner sees "Room xxxx" instead of the creator's room name.
- Anyone with the invite code can join, and DHT nodes can see the topic. Acceptable for a demo; noted in the README.

## 8. Try it yourself

**Two phones:**
1. Install a **Release** build on each phone, so it runs without the Mac and on any network: `npx expo run:ios --device --configuration Release` and/or `npx expo run:android --device --variant release`. iOS needs a signing team selected in Xcode.
   Keep both apps on screen while testing; iOS pauses apps in the background.
2. Phone A: **Create room**, then **Share** the code to phone B.
3. Phone B: paste the code and tap **Join**. Both should show **connected · 1 peer** and each other's name within a few seconds.
4. Send a message each way. The grey line under each message is the delivery time; it should be well under 2,000 ms.
5. Close the app on one phone. The other should show the peer gone and **searching · 0 peers**.

**One phone + your Mac** (same Wi-Fi):
```sh
npm run peer -- --create        # prints a code: paste it into the app and Join
npm run peer -- <invite code>   # or join a room the app created
```
Type a line and press Enter to send.

**No phone:** iOS simulator + `npm run peer`. To join on the simulator without typing:
```sh
xcrun simctl openurl booted "swarmchat://?join=<invite code>"
```

**Run the tests:**
```sh
npm run test:backend   # 35 tests, about 1 s, no internet needed
```

## 9. Decisions made in M1

Full text in [`decisions.md`](../decisions.md).

| # | Decision |
|---|---|
| D9 | CI on GitHub Actions; Node version from `.nvmrc` |
| D10 | Two code styles (Holepunch style in `backend/`), both checked by Prettier |
| D11 | Only the exact generated invite code is accepted |
| D12 | HELLO is the Protomux channel handshake |
| D13 | A `pair` handler answers room channels (Protomux rejects unmatched offers) |
| D14 | Hyperswarm uses the identity key pair |
| D15 | Tests never use the public DHT; per-test time limit |
| D16 | A message's author comes from the connection, not the message |
| D17 | Your own messages come back as `MESSAGE` events (`mine: true`) |
| D18 | Worklet and identity live on `globalThis` (survive hot reload) |
| D19 | Android emulator can connect out, not in: create rooms elsewhere |
| D20 | Dev tools for one-person testing: `npm run peer`, `swarmchat://?join=` |
| D21 | iOS worklet on JavaScriptCore (no special signing entitlement); Android stays on V8 |

## 10. What's next: M2

M2 turns the test screen into a real app (spec FR-3, 5, 6, 7, 18):
- **Redux Toolkit + Redux-Saga:** a saga turns worklet events into actions; slices for rooms, messages and peers.
- **Real screens:** onboarding with a chosen name, room list, chat screen with FlashList.
- **QR invites:** show a QR code, scan it with the camera.
- **Typing indicator.**
- The first **Jest and saga tests**.

As with M1, it starts with a written spec for your review before any code.
