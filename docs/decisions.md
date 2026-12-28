# Decisions log

Short records of choices and the versions they were made against. Numbered in the order they were made.

## 2026-12-26 — Foundation (M0)

**Versions checked against npm and upstream READMEs**

| Package | Version |
|---|---|
| expo | 58.1.5 (React Native 0.88.2, React 19.3) |
| expo-bare-kit | 0.4.1 |
| react-native-bare-kit | 0.17.1 |
| bare-rpc | 2.2.0 |
| hypercore-crypto | 3.7.0 |
| b4a / react-native-b4a | 1.9.1 / 0.1.1 |
| z32 | 1.1.0 |
| hyperswarm | 4.17.2 (native addons: sodium-native 5.3.0, udx-native 1.22.3) |
| protomux | 3.13.1 |
| compact-encoding | 3.8.0 |
| hyperdht (dev, testnet only) | 6.37.0 |

**D1. Pack the worker with `expo-bare-kit`, not hand-run `bare-pack`.**
The spec assumed `bare-pack` + `worklet.start(source)`. Upstream has moved to `bare-stow`, wrapped by the `expo-bare-kit` config plugin and Metro wrapper. The worker exports `start({ ipc })` and is imported as `expo-bare-kit/workers/backend/index`.

**D2. Lifecycle via static `Worklet.update(appState)`.**
`backend.start()` returns only `{ ipc }`, not the `Worklet` instance. bare-kit's static `Worklet.update / suspend / resume` act on all worklets, which is what FR-20 needs.

**D3. Shared IDs in JSON.**
`shared/rpc-commands.json` is required by the Bare worker and imported by TypeScript, so IDs can't drift. Payload types stay in `src/rpc/contract.ts`.

**D4. Node 22/24 LTS required.**
`sodium-native` 5.3 (via `hypercore-crypto`) segfaults on Node 23.4. It works on 22.24 and 24.24. `.nvmrc` = 24; `engines` set in `package.json`.

**D5. Routes live in `src/app/`.**
The SDK 58 template puts routes under `src/app/`. The spec's `app/` folder is updated to match.

**D6. Bundle ID `dev.swarmchat.app`.**
Neutral identifier, not tied to a personal domain.

**D7. RPC ID exports are `CommandIds` / `EventIds`, not `Commands` / `Events`.**
React Native's codegen Babel plugin reserves an export named `Commands` (for `codegenNativeCommands`) and fails the bundle if any module exports it.

**D8. Run Metro separately if `expo run:ios` reports a busy port.**
On this machine `expo run:ios` reported ports 8081/8082 as busy after compiling, although nothing was listening on them. Workaround: `npx expo start --dev-client` in one terminal, then `npx expo run:ios --no-bundler`.

**D9. CI on GitHub Actions, Node from `.nvmrc`.**
One job on `ubuntu-latest`: `npm ci` → `expo lint` → `typecheck` → `test:backend` → `test`. The Node version comes from `.nvmrc` (24), so CI and local tooling can't drift. Native builds are not run in CI (too slow for a demo; checked by hand per milestone).

**D10. Two code styles, both checked by Prettier.**
`backend/` follows the Holepunch "standard" style (no semicolons, no trailing commas) like the libraries it uses; `backend/.prettierrc` sets that. The React Native app and tests use the root `.prettierrc` (semicolons). `npm run format:check` runs in CI.

**D11. Only canonical invite codes are accepted.**
52 z-base-32 characters hold 260 bits, but a topic is 256 bits, so the last character has 4 padding bits and several codes decode to the same topic. `decodeInvite` re-encodes and rejects any code that isn't exactly the one we generate. Input is trimmed and lower-cased first, so pasted codes with spaces or capitals still work.

**D12. HELLO is the Protomux channel handshake.**
Protomux channels can carry a handshake that is sent with the channel open. Using it for HELLO means `onopen(hello)` already has the peer's name, so there is no "connected but nameless" state to handle.

**D13. A Protomux `pair` handler answers room channels.**
Protomux rejects a channel offer at once if the receiving side hasn't opened the same protocol and id, unless a `pair` handler is registered. Each connection registers one for `swarmchat/v1`: if the offered id is a room we're in, we open our side. Together with offering every joined room on connect (and on every existing connection when joining), peers pair up in shared rooms whoever joins first.

**D14. Hyperswarm uses the identity keypair.**
`new Hyperswarm({ keyPair })` with the keypair from INIT, so `socket.remotePublicKey` is the peer's identity key. Verified by the two-peer test (`PEER_JOINED.peerKey` equals the other side's INIT public key).

**D15. Tests never use the public DHT.**
`createBackend(ipc, { bootstrap })`: unit tests pass `[]` (an isolated DHT), two-peer tests pass a local `hyperdht/testnet` on 127.0.0.1. The app passes nothing and uses the public DHT. `node --test --test-timeout=60000` so a networking bug fails a test instead of hanging CI.

**D16. A message's author comes from the connection, not the message.**
`CHAT` carries only `{ id, text, ts, seq }`. The receiver fills in `authorKey` from the connection's `remotePublicKey`, which the Noise handshake proved, and `authorName` from that peer's HELLO. Any extra fields a peer sends (such as `authorKey` or `mine`) are dropped by `parseChat`. So a peer can't post in someone else's name.

**D17. Own messages come back as `MESSAGE` events.**
`SEND_MESSAGE` replies `{ id, ts }` and also emits `MESSAGE` with `mine: true`. The UI then has one path for every message; in M2 the saga uses the `id` to match an optimistic message to its confirmation.

**D18. The worklet and identity live on `globalThis` in the app.**
Fast Refresh re-runs modules and effects in development. With the "already booted" flag in a module variable, a hot reload started a second worklet with a new identity while the first kept running unseen. `bootWorklet()` and the dev screen's INIT are now memoised on `globalThis`, so hot reloads reuse them. A full JS reload still starts fresh, which is expected until the seed is persisted (M3).

**D19. Android emulator networking: connect out, not in.**
The emulator's user-mode NAT lets the app open connections but blocks incoming hole-punching, so an emulator that creates a room can't be reached. Joining from the emulator works. Real devices don't have this layer. Test plan: create rooms on the iOS simulator, a phone or `npm run peer`, and join from the emulator.

**D20. Dev tools for one-person testing.**
`npm run peer` (`scripts/peer.js`) runs the real `backend/` code in Node as a terminal chat peer on the public DHT, and the dev screen accepts `swarmchat://?join=<code>`. Both exist so one person with one phone (or only simulators) can test P2P. Neither ships in the app's logic: the dev screen is replaced in M2.

**D21. The iOS worklet runs on JavaScriptCore, not V8.**
V8 on iOS needs the `extended-virtual-addressing` entitlement, which only an app ID registered with that capability in the Apple Developer portal can carry. Plain team or wildcard profiles can't, so a phone install failed at signing. With `ios.engine: "javascriptcore"` in the `expo-bare-kit` plugin options the entitlement goes away and the app installs with any development profile. It also makes the iOS app smaller. Android stays on V8. Trade-off: JSC runs the P2P code with different performance from V8, so iOS numbers from M1 Phase 4 onward are on JSC. First run on an iPhone 16 Pro (iOS 27, Release build) started and kept running.

**Baseline (debug builds):**

| Device | Worklet boot | INIT round trip |
|---|---|---|
| iPhone 16 Pro simulator (iOS), M0 | 124 ms | 7 ms |
| iPhone 16 Pro simulator (iOS), M1 Phase 2 (Hyperswarm loaded) | 172 ms | 9 ms |
| Pixel 8 Pro emulator (Android 15, API 35), M0 | 95 ms | 8 ms |
| Pixel 8 Pro emulator (Android 15, API 35), M1 Phase 2 (Hyperswarm loaded) | 260 ms | 81 ms |

Single cold-start samples, debug builds. INIT now also creates the Hyperswarm/DHT instance (binds a UDP socket), so it is slower than in M0. Proper measurements (several runs, release build) are M4 work (NFR-2).
