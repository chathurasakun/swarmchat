// Command handlers for the worklet. Kept separate from index.js so they can be
// unit-tested in Node without starting a worklet.

const crypto = require('hypercore-crypto')
const b4a = require('b4a')
const { Rooms, decodeInvite, validRoomName, ROOM_NAME_MAX } = require('./rooms')
const { Network } = require('./swarm')
const { validText, TEXT_MAX } = require('./protocol')

const SEED_BYTES = 32
const NAME_MAX = 32

/**
 * @param {object} [opts]
 * @param {(event: string, payload: object) => void} [opts.emit]  sends an event to React Native
 * @param {Array} [opts.bootstrap]  DHT bootstrap nodes (tests use a local testnet)
 */
function createHandlers({ emit = () => {}, bootstrap } = {}) {
  // Identity lives only inside the worklet. The secret key is never sent
  // back to React Native (spec FR-2).
  let identity = null
  let network = null // started by INIT, because it needs the identity keypair
  const rooms = new Rooms()

  // Every command except INIT needs an identity first.
  function requireInit(command) {
    if (!identity) throw new Error(`${command}: not initialised`)
  }

  return {
    INIT({ seed, name }) {
      if (typeof seed !== 'string' || !/^[0-9a-f]+$/i.test(seed) || seed.length !== SEED_BYTES * 2) {
        throw new Error('INIT: seed must be 32 bytes as hex')
      }
      if (typeof name !== 'string' || name.trim().length === 0 || name.trim().length > NAME_MAX) {
        throw new Error(`INIT: name must be 1-${NAME_MAX} characters`)
      }

      // Same seed always gives the same Ed25519 keypair, so identity survives
      // restarts once the seed is persisted in secure storage (M3).
      const keyPair = crypto.keyPair(b4a.from(seed, 'hex'))

      // One identity per worklet. Calling INIT again with the same seed is
      // harmless (returns the same key); a different seed is a bug in the app.
      if (identity) {
        if (!b4a.equals(identity.keyPair.publicKey, keyPair.publicKey)) {
          throw new Error('INIT: already initialised')
        }
      } else {
        identity = { keyPair, name: name.trim() }
        network = new Network({ keyPair, name: identity.name, bootstrap, emit })
      }

      return { publicKey: b4a.toString(identity.keyPair.publicKey, 'hex') }
    },

    CREATE_ROOM({ name }) {
      requireInit('CREATE_ROOM')
      if (!validRoomName(name)) {
        throw new Error(`CREATE_ROOM: name must be 1-${ROOM_NAME_MAX} characters`)
      }
      const room = rooms.create(name)
      network.join(room)
      return { roomId: room.roomId, inviteCode: room.inviteCode }
    },

    JOIN_ROOM({ inviteCode }) {
      requireInit('JOIN_ROOM')
      const topic = decodeInvite(inviteCode)
      if (!topic) throw new Error('JOIN_ROOM: invalid invite code')
      const { room } = rooms.join(topic)
      network.join(room) // no-op if already joined
      return { roomId: room.roomId }
    },

    SEND_MESSAGE({ roomId, text }) {
      requireInit('SEND_MESSAGE')
      const room = typeof roomId === 'string' ? rooms.get(roomId) : null
      if (!room) throw new Error('SEND_MESSAGE: unknown room')
      if (!validText(text)) throw new Error(`SEND_MESSAGE: text must be 1-${TEXT_MAX} characters`)

      const message = {
        id: b4a.toString(crypto.randomBytes(16), 'hex'),
        text,
        ts: Date.now(),
        seq: room.seq++
      }
      network.send(room.roomId, message)
      return { id: message.id, ts: message.ts }
    },

    // Exposed for later phases and tests; not RPC commands.
    _identity() {
      return identity
    },
    _rooms() {
      return rooms
    },
    _network() {
      return network
    },
    async _close() {
      if (network) await network.destroy()
    }
  }
}

module.exports = { createHandlers }
