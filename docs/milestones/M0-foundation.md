# M0 · Foundation — Milestone report

| | |
|---|---|
| **Status** | ⚠️ Mostly done. Core goal met on iOS; 3 items carried over to M1 (see §7) |
| **Dates** | 26–28 Dec 2026 |
| **Commits** | `783cc28` feat: project foundation (M0) · `2fca683` docs(agents) |
| **Spec** | [`spec.md` §10, M0](../spec.md) |

---

## 1. Goal in one sentence

Prove the core idea works: **a React Native app can start a Bare worklet, send it a command, and get an answer back.**

Everything later (rooms, chat, sync) sits on top of this pipe, so it had to work first.

## 2. What the spec asked for

| # | Item | Result |
|---|---|---|
| 1 | Expo + TypeScript + Expo Router app | ✅ Done |
| 2 | Dev build running on **iOS simulator** | ✅ Done |
| 3 | Dev build running on **Android device** | ❌ Not done yet |
| 4 | Worker packed by expo-bare-kit and started from React Native | ✅ Done |
| 5 | `INIT` round trip: seed + name in, public key out, shown on screen | ✅ Done |
| 6 | ESLint, Prettier, Jest set up | ✅ Done (Jest has no tests yet) |
| 7 | CI workflow | ❌ Not done yet |

**"Done when":** *"app shows the public key on both platforms; checks pass in CI."*
→ Met on **iOS only**, and checks pass **locally only**. Android and CI move to the start of M1.

## 3. The result

On an iPhone 16 Pro simulator (debug build):

```
┌──────────────────────────┐
│        Swarmchat         │
│                          │
│      Worklet ready       │
│  0ec8f82f87f28fd47e55…   │   ← public key from the worklet
│                          │
│  Boot 124 ms · INIT 7 ms │
└──────────────────────────┘
```

- **Boot 124 ms:** time to start the Bare worklet and open the pipe.
- **INIT 7 ms:** one full command round trip, React Native → worklet → React Native, including key generation.

These are the first performance baselines for the project (spec NFR-2).

## 4. How it works

### 4.1 The flow, step by step

```
1. App opens
   src/app/index.tsx renders
        │
2. bootWorklet()                    src/worklet/boot.ts
   starts the Bare worklet
   and waits for the pipe
        │
3. new RpcClient(ipc)               src/rpc/client.ts
   wraps the pipe in a typed API
        │
4. React Native makes a seed
   (32 random bytes, expo-crypto)
        │
5. client.request('INIT', {seed, name})
        │
        ▼  ─── IPC pipe ───
6. backend/index.js
   routes command 1 → INIT handler
        │
7. backend/handlers.js
   checks seed and name
   seed → Ed25519 key pair
   keeps the secret key
        │
        ▼  ─── IPC pipe ───
8. reply { publicKey }
        │
9. Screen shows the public key
```

### 4.2 Every file, explained

**The shared contract**

| File | What it does |
|---|---|
| `shared/rpc-commands.json` | Numbers for every command (1–8) and event (100–105). **Both** sides read this file, so they can't disagree |
| `src/rpc/contract.ts` | TypeScript types for each command's request/reply and each event. A compile-time check fails if an ID has no type |

**React Native side**

| File | What it does |
|---|---|
| `src/worklet/boot.ts` | Starts the worklet **once** and reuses it. If boot fails, the next call retries |
| `src/rpc/client.ts` | `request(command, payload)` → typed promise. `onEvent(listener)` → subscribe to worklet events. Payloads are JSON |
| `src/app/index.tsx` | Temporary test screen: boots, sends INIT, shows the key and timings, or an error |
| `src/app/_layout.tsx` | Expo Router stack with light/dark theme |

**Worklet side (runs in Bare, not React Native)**

| File | What it does |
|---|---|
| `backend/index.js` | Entry point. expo-bare-kit calls `start({ ipc })`. Registers one RPC route per implemented command and does JSON encoding in one place |
| `backend/handlers.js` | The actual logic. Only `INIT` so far. Kept separate so it can be tested without a worklet |

**Build and config**

| File | What it does |
|---|---|
| `app.json` | App name, bundle ID `dev.swarmchat.app`, and the `expo-bare-kit` plugin listing `backend/index.js` as a worker |
| `metro.config.js` | Wraps Metro with `withBareKit`, which packs the worker every time Metro starts |
| `.nvmrc`, `package.json` `engines` | Pin Node 22/24 LTS (see Problem 2) |

**Tests**

| File | What it does |
|---|---|
| `test/backend/init.test.mjs` | Runs the **real** `backend/index.js` in Node over an in-memory pipe, using bare-rpc exactly like the app |

The 4 tests:
1. INIT returns a 64-character hex public key
2. Same seed → same key, even across separate sessions
3. A bad seed or an empty name is rejected with a clear error
4. Commands not built yet are rejected with `UNKNOWN_COMMAND`, not silently ignored

### 4.3 How the worklet gets into the app

```
backend/index.js
   │  Metro starts → withBareKit runs bare-stow
   ▼
.expo/bare-kit/backend/index/   (packed bundle)
   │  imported as 'expo-bare-kit/workers/backend/index'
   ▼
part of the app's JavaScript bundle

npx expo prebuild
   │  expo-bare-kit plugin links Bare Kit
   │  + native addons (e.g. sodium for crypto)
   ▼
ios/  (Swift package)   android/  (Gradle module)
```

Rule: **re-run `npx expo prebuild`** when the worklet starts using a package with native code (Hyperswarm will in M1).

## 5. What happened, in order

1. **Checked current docs before coding.** The spec had assumed older APIs. The Holepunch packages had changed (Problem 1).
2. **Created the app** with `create-expo-app` (Expo SDK 58, React Native 0.88) and removed the template's example screens.
3. **Installed** expo-bare-kit, react-native-bare-kit, bare-rpc, b4a, hypercore-crypto, z32 and expo-crypto.
4. **Wrote the contract, client, boot code, worklet and test screen.** TypeScript passed on the first run.
5. **Wrote backend tests.** They crashed Node (Problem 2) and passed on Node 24.
6. **Set up tooling:** ESLint (Expo config), Prettier, and Jest (`jest-expo`).
7. **Generated the iOS project** (`expo prebuild`). The Bare Kit plugin linked cleanly.
8. **Built for the simulator.** The build succeeded, but launch failed twice on a "port busy" error (Problem 3).
9. **Ran Metro separately** and launched. The bundle failed on a reserved name (Problem 4).
10. **Fixed it, reloaded,** and the screen showed **"Worklet ready"** with the key.
11. **Wrote docs:** README, architecture, decisions, agent rules.
12. **Committed and pushed** to GitHub as a public repo.

## 6. Problems and fixes

### Problem 1 · The planned APIs were out of date
- **Expected:** pack the worklet with `bare-pack` and start it with `worklet.start(source)`.
- **Found:** Holepunch now packs workers with `bare-stow`, wrapped by the `expo-bare-kit` config plugin. The worker exports `start({ ipc })`, and `start()` returns only `{ ipc }`.
- **Fix:** used `expo-bare-kit`. For app lifecycle, used bare-kit's **static** `Worklet.update(appState)`, since we don't get the Worklet object.
- **Lesson:** always check current docs for fast-moving libraries. This rule is now in `AGENTS.md`.
- Decisions D1, D2.

### Problem 2 · Tests crashed Node (exit code 139)
- **Symptom:** loading `hypercore-crypto` killed Node with a segmentation fault.
- **Cause:** its native addon `sodium-native` crashes on **Node 23.4**. It works on 22.24 and 24.24 (tested both).
- **Fix:** pinned Node 22/24 LTS (`.nvmrc` = 24, `engines` in `package.json`). On a machine with Node 23, prefix commands with `npx -p node@24`.
- Decision D4.

### Problem 3 · "Port busy" after a successful build
- **Symptom:** `expo run:ios` built fine (0 errors), then said port 8081, and later 8082, "became busy", although nothing was listening.
- **Cause:** looks like a false positive in Expo's port check.
- **Fix:** start Metro on its own (`npx expo start --dev-client`), then `npx expo run:ios --no-bundler`. This is in the README.
- Decision D8.

### Problem 4 · Bundle error: "'Commands' is a reserved export"
- **Symptom:** the app showed a red error instead of the screen.
- **Cause:** React Native's codegen Babel plugin reserves the export name `Commands` for native components.
- **Fix:** renamed the exports to `CommandIds` and `EventIds`.
- Decision D7.

### Smaller fixes
- `node --test test/backend/` didn't find tests on Node 23 → changed to a glob pattern.
- `npm test` failed with no Jest tests → added `--passWithNoTests` until M2 adds tests.
- Template LICENSE named Expo as copyright holder → changed to the project owner.
- ESLint scanned generated folders → ignored `ios/`, `android/` and `.expo/`.

## 7. Not done: carried over to M1 (Phase 0)

| Item | Why it's not done | Plan |
|---|---|---|
| **Android build and run** | Only iOS was built | Prebuild Android, run on an emulator or device |
| **CI workflow** | Deferred to keep M0 to the basic foundation | GitHub Actions: install → lint → typecheck → tests, on Node 24 |
| **Jest tests** | No React Native logic worth testing yet | First real tests come with Redux-Saga in M2 |

Also temporary in M0, by design:
- **A new seed every launch.** Saving it in secure storage is M3.
- **Name hard-coded** as "M0 tester". The onboarding screen is M2.

## 8. Try it yourself

```sh
cd ~/Documents/Projects/swarmchat
npm install

# checks (use `npx -p node@24` first if your Node is 23)
npx expo lint
npm run typecheck
npm run test:backend          # expect: pass 4, fail 0

# run on the iOS simulator
npx expo start --dev-client           # terminal 1
npx expo run:ios --no-bundler         # terminal 2
```

You should see **"Worklet ready"**, a 64-character key, and the timings.

**Quick experiments to understand it:**
1. In `backend/handlers.js`, change the name limit `NAME_MAX` to `3` and reload → the screen shows the error from the worklet. That's an error travelling back over RPC.
2. In `src/app/index.tsx`, call `client.request('CREATE_ROOM', { name: 'x' })` → you get `UNKNOWN_COMMAND`, because no handler exists yet.
3. Run `npm run test:backend` and read `test/backend/init.test.mjs` → it's the same pipe as the app, just in Node.

## 9. Decisions made in M0

All recorded in [`decisions.md`](../decisions.md):

- **D1** Pack the worker with expo-bare-kit, not bare-pack
- **D2** App lifecycle through static `Worklet.update(appState)`
- **D3** Command/event IDs in one shared JSON file
- **D4** Node 22/24 LTS required
- **D5** Routes live in `src/app/`
- **D6** Bundle ID `dev.swarmchat.app`
- **D7** Exports named `CommandIds` / `EventIds`
- **D8** Run Metro separately if the port check misfires

## 10. What's next

**M1 · Live chat**, built spec-first and in phases:
1. **Phase 0:** finish M0 (Android, CI)
2. Then rooms, invite codes, Hyperswarm connections and live messages between two devices

The M1 spec will be written and reviewed before any code.
