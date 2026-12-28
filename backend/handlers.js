// Command handlers for the worklet. Kept separate from index.js so they can be
// unit-tested in Node without starting a worklet.

const crypto = require('hypercore-crypto')
const b4a = require('b4a')

const SEED_BYTES = 32
const NAME_MAX = 32

function createHandlers() {
  // Identity lives only inside the worklet. The secret key is never sent
  // back to React Native (spec FR-2).
  let identity = null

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
      identity = { keyPair, name: name.trim() }

      return { publicKey: b4a.toString(keyPair.publicKey, 'hex') }
    },

    // Exposed for later milestones and tests; not an RPC command.
    _identity() {
      return identity
    }
  }
}

module.exports = { createHandlers }
