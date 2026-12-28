// Room registry for the worklet (spec FR-4, FR-6).
//
// A room is just a random 32-byte topic. Peers who know the topic find each
// other on the Hyperswarm DHT (Phase 2). The invite code is the same topic
// written as z-base-32 text, so sharing the code is sharing the room.

const crypto = require('hypercore-crypto')
const b4a = require('b4a')
const z32 = require('z32')

const TOPIC_BYTES = 32
const ROOM_NAME_MAX = 32

/** Topic bytes → invite code (52 lowercase z-base-32 characters). */
function encodeInvite(topic) {
  return z32.encode(topic)
}

/**
 * Invite code → topic bytes, or null if the code is not valid.
 *
 * 52 z-base-32 characters carry 260 bits but a topic is 256 bits, so several
 * codes could decode to the same topic. We only accept the canonical code
 * (the one encodeInvite would produce), so each room has exactly one code.
 */
function decodeInvite(code) {
  if (typeof code !== 'string') return null
  const clean = code.trim().toLowerCase()
  if (clean.length === 0) return null

  let topic
  try {
    topic = z32.decode(clean)
  } catch {
    return null // character outside the z-base-32 alphabet
  }
  if (topic.byteLength !== TOPIC_BYTES) return null
  if (encodeInvite(topic) !== clean) return null
  return topic
}

function validRoomName(name) {
  return typeof name === 'string' && name.trim().length > 0 && name.trim().length <= ROOM_NAME_MAX
}

class Rooms {
  constructor() {
    // roomId (topic as hex) → room
    this._rooms = new Map()
  }

  /** Create a new room with a fresh random topic. */
  create(name) {
    const topic = crypto.randomBytes(TOPIC_BYTES)
    return this._add(topic, name.trim())
  }

  /**
   * Join a room by topic. Joining a room we're already in returns the
   * existing room and changes nothing.
   *
   * The creator's room name isn't shared with peers yet, so joiners see a
   * placeholder built from the code (spec M1 §10).
   */
  join(topic) {
    const existing = this.get(b4a.toString(topic, 'hex'))
    if (existing) return { room: existing, created: false }
    const room = this._add(topic, `Room ${encodeInvite(topic).slice(0, 4)}`)
    return { room, created: true }
  }

  get(roomId) {
    return this._rooms.get(roomId) || null
  }

  list() {
    return [...this._rooms.values()]
  }

  _add(topic, name) {
    const room = {
      roomId: b4a.toString(topic, 'hex'),
      topic,
      name,
      inviteCode: encodeInvite(topic),
      // Our own message counter in this room. In M3 this becomes our
      // Hypercore length (each message's index in our log).
      seq: 0
    }
    this._rooms.set(room.roomId, room)
    return room
  }
}

module.exports = { Rooms, encodeInvite, decodeInvite, validRoomName, TOPIC_BYTES, ROOM_NAME_MAX }
