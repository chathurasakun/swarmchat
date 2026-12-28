// Peer-to-peer networking for the worklet (spec FR-9, FR-10, FR-12).
//
// How the pieces fit:
//
//   Hyperswarm   finds peers on the DHT by room topic and gives us ONE
//                encrypted connection per peer, even if we share many rooms.
//   Protomux     splits that connection into channels. We open one channel
//                per room, with the channel id set to the room topic.
//
// Pairing a room channel works from both directions:
//   - When we connect (or join a room while connected) we OFFER a channel for
//     every room we're in.
//   - When the peer offers a channel, our `pair` handler ANSWERS it if we're
//     in that room. Otherwise Protomux rejects it (it never waits).
// So two peers only "meet" in rooms they actually share, whoever joins first.

const Hyperswarm = require('hyperswarm')
const Protomux = require('protomux')
const b4a = require('b4a')
const { PROTOCOL, helloEncoding, chatEncoding, makeHello, parseHello, parseChat } = require('./protocol')

class Network {
  /**
   * @param {object} opts
   * @param {{ publicKey, secretKey }} opts.keyPair  identity keypair from INIT. Using it as the
   *        Hyperswarm (Noise) keypair makes every connection's remotePublicKey the peer's identity.
   * @param {string} opts.name                       our display name, sent in HELLO
   * @param {Array} [opts.bootstrap]                 DHT bootstrap nodes; tests pass a local testnet
   * @param {(event: string, payload: object) => void} opts.emit  sends an event to React Native
   */
  constructor({ keyPair, name, bootstrap, emit }) {
    this._publicKey = b4a.toString(keyPair.publicKey, 'hex')
    this._name = name
    this._emit = emit
    // roomId → { room, peers: Map<peerKey, { channel, chat, name }> }
    this._rooms = new Map()

    this._swarm = new Hyperswarm({ keyPair, bootstrap })
    this._swarm.on('connection', (socket) => this._onConnection(socket))
  }

  /** Start finding peers for a room. Safe to call twice. */
  join(room) {
    if (this._rooms.has(room.roomId)) return
    this._rooms.set(room.roomId, { room, peers: new Map() })
    this._emitStatus(room.roomId)

    // We may already be connected to someone (from another room) who is also
    // in this one, so offer the new room's channel on existing connections.
    for (const socket of this._swarm.connections) this._openChannel(socket, room)

    // server: announce ourselves on the DHT; client: look up others. Both,
    // so either side can be found first. Not awaited: discovery runs in the
    // background and peers arrive as 'connection' events.
    this._swarm.join(room.topic, { server: true, client: true })
  }

  /** Connected peers in a room: [{ peerKey, name }]. */
  peers(roomId) {
    const entry = this._rooms.get(roomId)
    if (!entry) return []
    return [...entry.peers].map(([peerKey, { name }]) => ({ peerKey, name }))
  }

  /**
   * Send a chat message to every connected peer in the room and echo it to
   * our own UI as a MESSAGE (mine: true), so the UI has a single path for
   * all messages. Peers who are offline right now miss it (no history until M3).
   */
  send(roomId, { id, text, ts, seq }) {
    const entry = this._rooms.get(roomId)
    if (!entry) throw new Error('unknown room')

    for (const peer of entry.peers.values()) peer.chat.send({ id, text, ts, seq })

    this._emit('MESSAGE', {
      roomId,
      message: { id, roomId, authorKey: this._publicKey, authorName: this._name, text, ts, seq, mine: true }
    })
  }

  async destroy() {
    await this._swarm.destroy()
  }

  _onConnection(socket) {
    // Resets and timeouts are normal (Wi-Fi changes, peer quits). Hyperswarm
    // reconnects by itself; without a listener the error would crash Bare.
    socket.on('error', noop)

    // Answer channels the peer offers for rooms we're in (id = room topic).
    const mux = Protomux.from(socket)
    mux.pair({ protocol: PROTOCOL }, (id) => {
      const entry = this._rooms.get(b4a.toString(id, 'hex'))
      if (entry) this._openChannel(socket, entry.room)
    })

    for (const { room } of this._rooms.values()) this._openChannel(socket, room)
  }

  _openChannel(socket, room) {
    const mux = Protomux.from(socket) // reuses the muxer if this socket already has one
    const peerKey = b4a.toString(socket.remotePublicKey, 'hex')

    const channel = mux.createChannel({
      protocol: PROTOCOL,
      id: room.topic,
      handshake: helloEncoding,
      onopen: (hello) => this._onPeerOpen(room.roomId, peerKey, channel, hello),
      onclose: () => this._onPeerClose(room.roomId, peerKey, channel)
    })
    if (!channel) return // already open or offered on this connection

    // Message slot 0: CHAT. Registered before open, same order on both sides.
    const chat = channel.addMessage({
      encoding: chatEncoding,
      onmessage: (msg) => this._onChat(room.roomId, peerKey, msg)
    })
    channel.userData = { chat }

    // Our HELLO travels as the handshake of the channel open.
    channel.open(makeHello(this._name))
  }

  _onPeerOpen(roomId, peerKey, channel, hello) {
    const entry = this._rooms.get(roomId)
    if (!entry) return channel.close()

    const peer = parseHello(hello)
    if (!peer) {
      this._emit('ERROR', { code: 'BAD_PEER_MESSAGE', message: 'A peer sent an invalid HELLO', roomId })
      return channel.close()
    }

    // A reconnect can open a new channel before the old one has closed.
    // Keep the newest channel but don't announce the same peer twice.
    const alreadyHere = entry.peers.has(peerKey)
    entry.peers.set(peerKey, { channel, chat: channel.userData.chat, name: peer.name })
    if (alreadyHere) return

    this._emit('PEER_JOINED', { roomId, peerKey, name: peer.name })
    this._emitStatus(roomId)
  }

  _onPeerClose(roomId, peerKey, channel) {
    const entry = this._rooms.get(roomId)
    if (!entry) return
    // Ignore a stale channel that was already replaced by a newer one.
    const current = entry.peers.get(peerKey)
    if (!current || current.channel !== channel) return

    entry.peers.delete(peerKey)
    this._emit('PEER_LEFT', { roomId, peerKey })
    this._emitStatus(roomId)
  }

  _onChat(roomId, peerKey, msg) {
    const entry = this._rooms.get(roomId)
    const peer = entry && entry.peers.get(peerKey)
    if (!peer) return // channel already replaced or room gone

    const chat = parseChat(msg)
    if (!chat) {
      // Drop it and tell the UI, but keep the connection: one bad message
      // shouldn't cut the peer off.
      this._emit('ERROR', { code: 'BAD_PEER_MESSAGE', message: 'A peer sent an invalid message', roomId })
      return
    }

    this._emit('MESSAGE', {
      roomId,
      // The author is whoever owns this connection: the Noise handshake proved
      // their key, so a peer can't send messages in someone else's name.
      message: { ...chat, roomId, authorKey: peerKey, authorName: peer.name, mine: false }
    })
  }

  _emitStatus(roomId) {
    const peers = this._rooms.get(roomId).peers.size
    this._emit('ROOM_STATUS', { roomId, status: peers > 0 ? 'connected' : 'searching', peers })
  }
}

function noop() {}

module.exports = { Network }
