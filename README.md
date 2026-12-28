# Swarmchat

**A peer-to-peer chat app for iOS and Android. No servers, no accounts.**

Phones find each other and talk directly over an encrypted connection. The P2P core runs **on the phone** inside a [Bare](https://github.com/holepunchto/bare) worklet, and React Native only draws the screens.

> 🚧 **Work in progress.** The foundation works: the app starts the P2P core and creates your identity. Rooms and chat are being built now. See the [roadmap](#roadmap).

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
2. **A room is a secret code.** Creating a room makes a random code, which you share as a QR code.
3. **Phones find each other.** Both phones look up the code on a public peer-to-peer network (a DHT), then connect directly. The DHT never sees your messages.
4. **Everyone writes in their own log.** Each message is added to your own signed, append-only log. Friends' phones sync your log and check your signature.

Want the details? Read [`docs/architecture.md`](docs/architecture.md).

## Tech stack

| Part | Tools |
|---|---|
| App | React Native, Expo, TypeScript, Expo Router |
| State | Redux Toolkit, Redux-Saga *(coming in M2)* |
| P2P core | Bare, react-native-bare-kit, Hyperswarm, Hypercore *(coming in M1/M3)* |
| Bridge | bare-rpc (typed commands and events) |
| Tests | Node test runner, Jest |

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

You should see **"Worklet ready"** and your public key.

> **Port busy error?** If `npm run ios` says the port is busy after building, run Metro separately:
> `npx expo start --dev-client` in one terminal, then `npx expo run:ios --no-bundler` in another.

### Check your changes

```sh
npx expo lint          # lint
npm run typecheck      # TypeScript
npm run test:backend   # P2P core tests (run in Node)
npm test               # React Native tests (Jest)
```

## Project structure

```
backend/      P2P core: runs in the Bare worklet
shared/       command and event IDs used by both sides
src/app/      screens (Expo Router)
src/rpc/      typed RPC contract and client
src/worklet/  starts the worklet
test/         P2P core tests
docs/         spec, architecture, decisions
```

## Roadmap

- [x] **M0 · Foundation:** Expo app, Bare worklet, typed RPC, identity *(iOS and Android. [Report](docs/milestones/M0-foundation.md))*
- [ ] **M1 · Live chat:** create and join rooms, peers connect, real-time messages *(in progress. [Spec](docs/milestones/M1-live-chat.md))*
- [ ] **M2 · App structure:** Redux-Saga, room list, QR invites, typing indicator
- [ ] **M3 · History:** saved identity, messages survive restarts, offline catch-up
- [ ] **M4 · Mobile polish:** background pause/resume, performance on long chats
- [ ] **M5 · Publish:** integration tests, CI, demo GIF

## Docs

- [Architecture](docs/architecture.md): how the pieces fit together
- [Spec](docs/spec.md): requirements and milestones
- [Decisions](docs/decisions.md): choices made and why
- [M0 report](docs/milestones/M0-foundation.md): what was built, problems hit, and fixes
- [M1 spec](docs/milestones/M1-live-chat.md): live chat plan, phases and progress

## Limits

This is a demo, not a security-audited product. Two phones must be online at the same time to sync, because there's no server holding messages in between.

## Licence

[MIT](LICENSE)
