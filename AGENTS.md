This is an Expo/React Native mobile application. Prioritize mobile-first patterns, performance, and cross-platform compatibility.

## Expo has changed — do not trust your training data

Expo ships breaking changes every SDK release. APIs you remember are likely renamed, moved, or removed. Before writing any code that touches an Expo, EAS, or React Native API:

1. Read the major version of the `expo` package in `package.json`.
2. Fetch the matching versioned docs: `https://docs.expo.dev/versions/v<major>.0.0/`
3. For anything else, fetch https://docs.expo.dev/llms.txt — an index of all Expo docs with corrections to common LLM misconceptions. Follow its links to the specific page you need; never answer from memory.

## Commands

Use `bunx` instead of `npx` if the project uses bun (`bun.lock` present).

```bash
npx expo install <package>  # ALWAYS use instead of npm/yarn/pnpm/bun add — resolves SDK-compatible versions
npx expo start              # start the dev server
npx expo lint               # lint
npx tsc --noEmit            # typecheck
npx expo-doctor             # diagnose dependency and config issues
npx expo install --fix      # fix incompatible package versions
```

Run lint and typecheck before declaring any task done.

## Navigation & Routing

- Use **Expo Router** for all navigation. Routes live in `src/app/` — every file there is a screen, `_layout.tsx` files define navigators. Keep non-route code (components, hooks, utils) outside `src/app/`.
- Import `Link`, `router`, and `useLocalSearchParams` from `expo-router`.
- Docs: https://docs.expo.dev/router/introduction.md

## Building with EAS

Use EAS to build, sign, and submit the app in the cloud (`eas build`, `eas submit`) and to ship over-the-air updates (`eas update`) — no local Xcode or Android Studio required. Run EAS CLI as `bunx eas-cli <command>` in Bun projects, or `npx eas-cli@latest <command>` otherwise; substitute that for bare `eas` in docs examples.
Docs: https://docs.expo.dev/eas/index.md

## Rules

- If `ios/` and `android/` directories do not exist, they are generated (Continuous Native Generation). Never create or edit them by hand — configure native behavior in `app.json` and config plugins.
- Expo Go only includes its bundled native modules. After adding a library with native code, the app needs a development build: `npx expo run:ios|android` locally, or `eas build --profile development`.
- Prefer recommended Expo modules over third-party libraries, and check your available skills before adding dependencies. Docs: https://docs.expo.dev/versions/latest/index.md

## Swarmchat project rules

Read `docs/spec.md` (requirements, milestones) and `docs/architecture.md` before changing code. Record choices and package versions in `docs/decisions.md`.

1. Work one milestone at a time. Before coding, restate the milestone's FR IDs and "Done when" criteria.
2. Check current package docs before using any Holepunch (Bare, bare-kit, Hyperswarm, Hypercore) or Expo API. Do not rely on remembered APIs.
3. `shared/rpc-commands.json` + `src/rpc/contract.ts` are the single source of truth for the RN <-> worklet contract. Change them first.
4. Node 22 or 24 LTS only (`sodium-native` crashes on Node 23). If the system Node is 23, prefix commands with `npx -p node@24`.
5. Before declaring a task done, run: `npx expo lint`, `npm run typecheck`, `npm run test:backend`, `npm test`. Report failures honestly.
6. When the worker gains a dependency with a native addon, re-run `npx expo prebuild`.
7. Small, focused commits that reference FR IDs, e.g. `feat(rooms): QR join flow [FR-5, FR-6]`. **No `Co-Authored-By` trailers or AI attribution** in commit messages or PR descriptions.
8. No features outside the spec without asking. Stretch items only after M5.
9. Never commit or log seeds, secret keys or keystores.
10. Explain non-obvious P2P logic with short comments; end each milestone with a plain-language summary.
