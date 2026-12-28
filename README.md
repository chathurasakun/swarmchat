# Swarmchat

[![CI](https://github.com/chathurasakun/swarmchat/actions/workflows/ci.yml/badge.svg)](https://github.com/chathurasakun/swarmchat/actions/workflows/ci.yml)

**A peer-to-peer chat app for iOS and Android. No servers, no accounts.**

Phones find each other and talk directly over an encrypted connection. The P2P core runs **on the phone** inside a [Bare](https://github.com/holepunchto/bare) worklet, and React Native only draws the screens.

> 🚧 **Work in progress.** The P2P core can already create rooms, find peers over the network and swap names, all covered by tests. Live messages are being built now, and the chat screens come after that. See [what works today](#what-works-today) and the [roadmap](#roadmap).

---

## How it works

```
┌─────────── Your phone ───────────┐
│                                  │
│  React Native  (screens, Redux)  │
│        │                         │
│        │  RPC over a local pipe  │
│        ▼                         │
│  Bare worklet  (P2P core)        │
│   · Hyperswarm  find peers       │
│   · Hypercore   store messages   │
│                                  │
└────────┬─────────────────────────┘
         │  direct, end-to-end encrypted
         ▼
   Your friend's phone
```

1. **You are a key pair.** On first launch the app creates a key pair on your phone. Your public key is your ID. There's no sign-up.
2. **A room is a secret code.** Creating a room makes a random 32-byte code, shared as 52 easy-to-read characters (z-base-32). A QR code comes in M2.
3. **Phones find each other.** Both phones look up the code on a public peer-to-peer network (a DHT), then connect directly. The DHT never sees your messages. Inside that one connection, each shared room gets its own channel, and the phones first swap a hello with their names.
4. **Everyone writes in their own log** *(M3)*. Each message is added to your own signed, append-only log. Friends' phones sync your log and check your signature.

Want the details? Read [`docs/architecture.md`](docs/architecture.md).

## What works today

| Feature | Status |
|---|---|
| App starts the P2P core and creates your key pair (iOS and Android) | ✅ |
| Create a room and get an invite code; join with a pasted code | ✅ P2P core |
| Peers find each other, swap names, and see who joins or leaves | ✅ P2P core, tested with 2–3 peers |
| Send and receive live messages | 🚧 building now |
| Chat screens on the phone | ⏳ next (M1 Phase 4) |

"✅ P2P core" means it works and is tested in the worklet code, but there's no screen for it yet. Today the app itself shows "Worklet ready" and your public key.

## Tech stack

| Part | Tools |
|---|---|
| App | React Native, Expo, TypeScript, Expo Router |
| State | Redux Toolkit, Redux-Saga *(coming in M2)* |
| P2P core | Bare, react-native-bare-kit, Hyperswarm, Protomux, Hypercore *(coming in M3)* |
| Bridge | bare-rpc (typed commands and events) |
| Tests | Node test runner (incl. multi-peer tests on a local DHT), Jest |
| CI | GitHub Actions: lint, format, typecheck, tests on Node 24 |

## Getting started

### You need

- **Node 22 or 24 LTS.** Node 23 isn't supported because a crypto addon crashes on it.
- **Xcode** for iOS, and/or **Android Studio** with an emulator or a device.
- A **development build**. Expo Go can't load the Bare Kit native module.

### Run it

```sh
git clone https://github.com/chathurasakun/swarmchat.git
cd swarmchat
npm install
npm run ios        # or: npm run android
```

You should see **"Worklet ready"** and your public key. On start the app also joins the public DHT, so it needs a network connection.

> **Port busy error?** If `npm run ios` says the port is busy after building, run Metro separately:
> `npx expo start --dev-client` in one terminal, then `npx expo run:ios --no-bundler` in another.

### Check your changes

```sh
npx expo lint          # lint
npm run format:check   # formatting (Prettier)
npm run typecheck      # TypeScript
npm run test:backend   # P2P core tests (run in Node)
npm test               # React Native tests (Jest)
```

The P2P core tests start real peers on a small DHT on your own machine (127.0.0.1), so they need no internet and take about a second. CI runs all of these on every push.

## Project structure

```
backend/      P2P core: runs in the Bare worklet
  index.js      entry point: commands in, events out
  handlers.js   what each command does
  rooms.js      rooms and invite codes
  swarm.js      finding peers, one channel per room
  protocol.js   messages peers send each other
shared/       command and event IDs used by both sides
src/app/      screens (Expo Router)
src/rpc/      typed RPC contract and client
src/worklet/  starts the worklet
test/         P2P core tests, incl. multi-peer tests
docs/         spec, architecture, decisions, milestone reports
.github/      CI workflow
```

## Roadmap

- [x] **M0 · Foundation:** Expo app, Bare worklet, typed RPC, identity *(iOS and Android. [Report](docs/milestones/M0-foundation.md))*
- [ ] **M1 · Live chat:** create and join rooms, peers connect, real-time messages *([Spec and progress](docs/milestones/M1-live-chat.md))*
  - [x] Phase 0: Android build and CI
  - [x] Phase 1: rooms and invite codes
  - [x] Phase 2: peer discovery, hello handshake, join/leave events
  - [ ] Phase 3: live messages
  - [ ] Phase 4: test screen and a two-device test
- [ ] **M2 · App structure:** Redux-Saga, room list, QR invites, typing indicator
- [ ] **M3 · History:** saved identity, messages survive restarts, offline catch-up
- [ ] **M4 · Mobile polish:** background pause/resume, performance on long chats
- [ ] **M5 · Publish:** demo GIF, final docs and metrics

## Docs

- [Architecture](docs/architecture.md): how the pieces fit together
- [Spec](docs/spec.md): requirements and milestones
- [Decisions](docs/decisions.md): choices made and why
- [M0 report](docs/milestones/M0-foundation.md): what was built, problems hit, and fixes
- [M1 spec](docs/milestones/M1-live-chat.md): live chat plan, phases and progress

## Limits

This is a demo, not a security-audited product.

- Two phones must be online at the same time to sync, because there's no server holding messages in between.
- Anyone who has a room's invite code can join it, so share codes only with people you trust.
- Until M3, messages and your identity are not saved: each app launch is a fresh start.

## Licence

[MIT](LICENSE)
