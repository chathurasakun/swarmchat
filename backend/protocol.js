// The swarmchat/v1 wire protocol: what two peers say to each other inside one
// Protomux channel (one channel per shared room, spec FR-10).
//
// HELLO is the channel handshake: Protomux sends it as part of opening the
// channel, so `onopen(hello)` on the other side already has our name. That
// means there is never a moment where a peer is connected but nameless.

const c = require('compact-encoding')

const PROTOCOL = 'swarmchat/v1'
const APP_VERSION = '0.1.0'
const NAME_MAX = 32

// JSON keeps wire messages readable while debugging (architecture §13 Q4).
const helloEncoding = c.json

/** Our HELLO: { name, appVersion }. The room is the channel id, so no topic field. */
function makeHello(name) {
  return { name, appVersion: APP_VERSION }
}

/** A peer's HELLO, validated. Returns a clean object or null. Never throws. */
function parseHello(hello) {
  if (!hello || typeof hello !== 'object') return null
  const { name, appVersion } = hello
  if (typeof name !== 'string') return null
  const clean = name.trim()
  if (clean.length === 0 || clean.length > NAME_MAX) return null
  if (typeof appVersion !== 'string' || appVersion.length > 32) return null
  return { name: clean, appVersion }
}

module.exports = { PROTOCOL, APP_VERSION, helloEncoding, makeHello, parseHello }
