# Swarmchat

[![CI](https://github.com/chathurasakun/swarmchat/actions/workflows/ci.yml/badge.svg)](https://github.com/chathurasakun/swarmchat/actions/workflows/ci.yml)

**A peer-to-peer chat app for iOS and Android. No servers, no accounts.**

Phones find each other and talk directly over an encrypted connection. The P2P core runs **on the phone** inside a [Bare](https://github.com/holepunchto/bare) worklet, and React Native only draws the screens.

> 🚧 **Work in progress.** Live P2P chat works, tested between two real iPhones: create a room, share the code, and chat in real time, with no server. It runs on a simple test screen for now; the real app screens and saved history come next. See [what works today](#what-works-today) and the [roadmap](#roadmap).

<p align="center">
  <img src="docs/images/m1-test-screen-ios.png" width="280" alt="Swarmchat test screen on the iPhone simulator: connected to one peer, with a message that arrived in 8 ms">
  <br>
  <sub>The M1 test screen on the iPhone simulator, connected to a peer on the Mac. The message arrived in 8 ms.</sub>
</p>

---

## How it works

```
┌─────────── Your phone ───────────┐
│                                  │
│  React Native  (screens)         │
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
4. **Messages go straight to the other phone** over that channel. Who sent a message is taken from the encrypted connection itself, so nobody can post in someone else's name.
5. **Everyone writes in their own log** *(M3)*. Each message is added to your own signed, append-only log. Friends' phones sync your log and check your signature.

Want the details? Read [`docs/architecture.md`](docs/architecture.md).

## What works today

| Feature | Status |
|---|---|
| App starts the P2P core and creates your key pair (iOS and Android) | ✅ |
| Create a room and get an invite code; join with a pasted code | ✅ |
| Peers find each other, swap names, and see who joins or leaves | ✅ |
| Send and receive live messages (5–8 ms between simulator and Mac) | ✅ |
| Simple test screen on iOS and Android | ✅ |
| Tested on simulator and emulator over the public DHT | ✅ iOS fully; Android connects (sending from its screen still to check) |
| Tested on two real phones (iPhone 16 Pro ↔ iPhone 15) | ✅ |
| Real app screens, QR codes, saved history | ⏳ M2–M3 |

Messages aren't saved yet: they live only while the app is open. 35 automated tests cover the P2P core, including multi-peer tests and a peer that sends bad data.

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

The app starts with a generated name (like `iPhone-417`) and your public key. It joins the public DHT, so it needs a network connection.

### Try a chat

1. On one device tap **Create room**, then **Share** the code to the other device.
2. On the other device paste the code and tap **Join**. Within a few seconds both show **connected · 1 peer**.
3. Send messages both ways. The grey line under each message shows how long it took to arrive.

**Only one device?** Chat with it from your Mac's terminal (same Wi-Fi):

```sh
npm run peer -- --create        # prints an invite code; paste it into the app
npm run peer -- <invite code>   # or join a room the app created
```

Type a line and press Enter to send. It runs the same P2P code as the app, in Node (22 or 24).

> **Testing on the Android emulator?** It can join rooms but can't be reached when it creates one (the emulator's extra NAT layer blocks incoming connections). Create the room on the other device. Real phones don't have this problem.
>
> **iOS simulator shortcut:** `xcrun simctl openurl booted "swarmchat://?join=<invite code>"` joins a room without typing.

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
src/app/      screens (Expo Router); today a test chat screen
src/dev/      state for the test screen (replaced by Redux in M2)
src/rpc/      typed RPC contract and client
src/worklet/  starts the worklet
test/         P2P core tests, incl. multi-peer tests
scripts/      dev tools: terminal chat peer
docs/         spec, architecture, decisions, milestone reports
.github/      CI workflow
```

## Roadmap

- [x] **M0 · Foundation:** Expo app, Bare worklet, typed RPC, identity *(iOS and Android. [Report](docs/milestones/M0-foundation.md))*
- [x] **M1 · Live chat:** create and join rooms, peers connect, real-time messages *([Report](docs/milestones/M1-report.md) · [Spec](docs/milestones/M1-live-chat.md))*
  - [x] Phase 0: Android build and CI
  - [x] Phase 1: rooms and invite codes
  - [x] Phase 2: peer discovery, hello handshake, join/leave events
  - [x] Phase 3: live messages
  - [x] Phase 4: test screen, tested on simulator and emulator
  - [x] Two real phones
- [ ] **M2 · App structure:** Redux-Saga, room list, QR invites, typing indicator
- [ ] **M3 · History:** saved identity, messages survive restarts, offline catch-up
- [ ] **M4 · Mobile polish:** background pause/resume, performance on long chats
- [ ] **M5 · Publish:** demo GIF, final docs and metrics

## Docs

- [Architecture](docs/architecture.md): how the pieces fit together
- [Spec](docs/spec.md): requirements and milestones
- [Decisions](docs/decisions.md): choices made and why
- [M0 report](docs/milestones/M0-foundation.md): what was built, problems hit, and fixes
- [M1 report](docs/milestones/M1-report.md): live chat, how it works, problems and fixes
- [M1 spec](docs/milestones/M1-live-chat.md): the plan, phases and progress log
- [M1 code tour](docs/walkthroughs/M1-code-tour.md): every M1 file explained in plain language, with exercises

## Limits

This is a demo, not a security-audited product.

- Two phones must be online at the same time to sync, because there's no server holding messages in between.
- Anyone who has a room's invite code can join it, so share codes only with people you trust.
- Until M3, messages and your identity are not saved: each app launch is a fresh start.

## Licence

[MIT](LICENSE)
