// The swarmchat/v1 wire protocol: what two peers say to each other inside one
// Protomux channel (one channel per shared room, spec FR-10).
//
// HELLO is the channel handshake: Protomux sends it as part of opening the
// channel, so `onopen(hello)` on the other side already has our name. That
// means there is never a moment where a peer is connected but nameless.
//
// CHAT is the only message type on the channel (Protomux message slot 0).
// Both sides must register message types in the same order, so new types are
// only ever appended.

const c = require('compact-encoding')

const PROTOCOL = 'swarmchat/v1'
const APP_VERSION = '0.1.0'
const NAME_MAX = 32
const TEXT_MAX = 2000 // spec FR-19

// JSON keeps wire messages readable while debugging (architecture §13 Q4).
const helloEncoding = c.json
const chatEncoding = c.json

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

/** Message text rule, used for our own sends and for peers' messages alike. */
function validText(text) {
  return typeof text === 'string' && text.trim().length > 0 && text.length <= TEXT_MAX
}

/**
 * A peer's CHAT { id, text, ts, seq }, validated. Returns a clean object or
 * null. Never throws: peers are untrusted.
 */
function parseChat(chat) {
  if (!chat || typeof chat !== 'object') return null
  const { id, text, ts, seq } = chat
  if (typeof id !== 'string' || !/^[0-9a-f]{32}$/.test(id)) return null
  if (!validText(text)) return null
  if (!Number.isSafeInteger(ts) || ts < 0) return null
  if (!Number.isSafeInteger(seq) || seq < 0) return null
  return { id, text, ts, seq }
}

module.exports = {
  PROTOCOL,
  APP_VERSION,
  TEXT_MAX,
  helloEncoding,
  chatEncoding,
  makeHello,
  parseHello,
  validText,
  parseChat
}
