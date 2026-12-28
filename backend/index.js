// Swarmchat P2P core. Runs inside a Bare worklet (react-native-bare-kit),
// never on the React Native JS thread. React Native talks to it over IPC
// using bare-rpc; see shared/rpc-commands.json for the command and event IDs.
//
// expo-bare-kit packs this file with bare-stow and calls start({ ipc }).

const RPC = require('bare-rpc')
const b4a = require('b4a')
const { createHandlers } = require('./handlers')
const { commands, events } = require('../shared/rpc-commands.json')

/**
 * Wire the handlers to an IPC stream. Split out from start() so tests can
 * pass options, such as a local DHT testnet (opts.bootstrap).
 */
function createBackend(ipc, opts = {}) {
  let rpc = null

  // Events (worklet → React Native) have no reply. bare-rpc drops events sent
  // after the session ends, so this is safe to call during shutdown.
  function emit(name, payload) {
    rpc.event(events[name]).send(b4a.from(JSON.stringify(payload)))
  }

  const handlers = createHandlers({ emit, bootstrap: opts.bootstrap })
  const router = new RPC.CommandRouter()

  // Payloads are UTF-8 JSON for the MVP (spec §7). Each handler takes and
  // returns plain objects; this wrapper does the encoding in one place.
  for (const [name, id] of Object.entries(commands)) {
    const handler = handlers[name]
    if (!handler) continue // not implemented yet: bare-rpc rejects with UNKNOWN_COMMAND

    router.respond(id, async (req, data) => {
      const payload = data && data.byteLength ? JSON.parse(b4a.toString(data)) : {}
      const result = await handler(payload)
      return b4a.from(JSON.stringify(result ?? {}))
    })
  }

  rpc = new RPC(ipc, router)

  return {
    rpc,
    /** Leave the swarm and close connections. */
    close: () => handlers._close()
  }
}

module.exports = function start({ ipc }) {
  return createBackend(ipc)
}
module.exports.createBackend = createBackend
