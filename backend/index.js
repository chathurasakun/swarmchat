// Swarmchat P2P core. Runs inside a Bare worklet (react-native-bare-kit),
// never on the React Native JS thread. React Native talks to it over IPC
// using bare-rpc; see shared/rpc-commands.json for the command IDs.
//
// expo-bare-kit packs this file with bare-stow and calls start({ ipc }).

const RPC = require('bare-rpc')
const b4a = require('b4a')
const { createHandlers } = require('./handlers')
const { commands } = require('../shared/rpc-commands.json')

module.exports = function start({ ipc }) {
  const handlers = createHandlers()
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

  return new RPC(ipc, router)
}
