// State for the M1 dev chat screen (throwaway: M2 replaces this with Redux
// Toolkit slices and Redux-Saga). It shows the same idea the sagas will use:
// the worklet owns the P2P state, and the UI is just a projection of the
// events it emits.
import * as Crypto from 'expo-crypto';
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { Platform } from 'react-native';

import type { RpcClient } from '@/rpc/client';
import type { EventMap, EventName, Message, RoomStatus } from '@/rpc/contract';
import { bootWorklet } from '@/worklet/boot';

export type Peer = { peerKey: string; name: string };
export type ChatMessage = Message & { receivedAt: number };
export type RoomView = { status: RoomStatus; peers: Peer[]; messages: ChatMessage[] };

export type Session =
  | { phase: 'booting' }
  | { phase: 'ready'; name: string; publicKey: string; bootMs: number; initMs: number }
  | { phase: 'error'; message: string };

type AnyEvent = { [K in EventName]: { name: K; payload: EventMap[K] } }[EventName];
type Rooms = Record<string, RoomView>;

const emptyRoom: RoomView = { status: 'searching', peers: [], messages: [] };

/** Folds one worklet event into the per-room view. Pure, so M2 can reuse the idea in reducers. */
function roomsReducer(rooms: Rooms, { event, at }: { event: AnyEvent; at: number }): Rooms {
  if (event.name === 'ERROR') return rooms;
  const { roomId } = event.payload;
  const room = rooms[roomId] ?? emptyRoom;

  switch (event.name) {
    case 'ROOM_STATUS':
      return { ...rooms, [roomId]: { ...room, status: event.payload.status } };
    case 'PEER_JOINED': {
      const { peerKey, name } = event.payload;
      const peers = [...room.peers.filter((p) => p.peerKey !== peerKey), { peerKey, name }];
      return { ...rooms, [roomId]: { ...room, peers } };
    }
    case 'PEER_LEFT': {
      const peers = room.peers.filter((p) => p.peerKey !== event.payload.peerKey);
      return { ...rooms, [roomId]: { ...room, peers } };
    }
    case 'MESSAGE': {
      const { message } = event.payload;
      if (room.messages.some((m) => m.id === message.id)) return rooms;
      const messages = [...room.messages, { ...message, receivedAt: at }];
      return { ...rooms, [roomId]: { ...room, messages } };
    }
    default:
      return rooms;
  }
}

function toHex(bytes: Uint8Array) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** "iPhone-417" / "Android-052": a readable name until onboarding exists (M2). */
function defaultName() {
  const n = Crypto.getRandomBytes(2);
  const suffix = String(((n[0] << 8) | n[1]) % 1000).padStart(3, '0');
  return `${Platform.OS === 'ios' ? 'iPhone' : 'Android'}-${suffix}`;
}

type Identity = { name: string; publicKey: string; initMs: number };

// One identity per worklet: INIT with a different seed is rejected. Kept on
// globalThis so Fast Refresh (which re-runs effects) reuses it.
const g = globalThis as typeof globalThis & { __swarmchatIdentity?: Promise<Identity> };

function initOnce(client: RpcClient): Promise<Identity> {
  if (!g.__swarmchatIdentity) {
    g.__swarmchatIdentity = (async () => {
      // M1 only: a fresh seed each launch. M3 keeps it in expo-secure-store (FR-1).
      const seed = toHex(Crypto.getRandomBytes(32));
      const name = defaultName();
      const started = Date.now();
      const { publicKey } = await client.request('INIT', { seed, name });
      return { name, publicKey, initMs: Date.now() - started };
    })();
    g.__swarmchatIdentity.catch(() => {
      g.__swarmchatIdentity = undefined;
    });
  }
  return g.__swarmchatIdentity;
}

function errorText(err: unknown) {
  return err instanceof Error ? err.message : String(err);
}

export function useDevChat() {
  const [session, setSession] = useState<Session>({ phase: 'booting' });
  const [rooms, dispatch] = useReducer(roomsReducer, {});
  const [lastError, setLastError] = useState<string | null>(null);
  const client = useRef<RpcClient | null>(null);

  // Boot the worklet, subscribe to its events, then INIT with a fresh identity.
  useEffect(() => {
    let cancelled = false;
    let unsubscribe = () => {};
    (async () => {
      try {
        const booted = await bootWorklet();
        if (cancelled) return;
        client.current = booted.client;

        // Subscribe BEFORE any command, so no event is missed.
        unsubscribe = booted.client.onEvent((event) => {
          const at = Date.now();
          if (event.name === 'ERROR') setLastError(`${event.payload.code}: ${event.payload.message}`);
          if (event.name === 'MESSAGE' && !event.payload.message.mine) {
            // Delivery time for the M1 "under 2 s" check. Needs both clocks
            // roughly in sync (phones on network time are).
            const { authorName, ts } = event.payload.message;
            console.log(`[swarmchat] message from ${authorName} delivered in ${at - ts} ms`);
          }
          dispatch({ event, at });
        });

        const identity = await initOnce(booted.client);
        if (!cancelled) setSession({ phase: 'ready', ...identity, bootMs: booted.bootMs });
      } catch (err) {
        if (!cancelled) setSession({ phase: 'error', message: errorText(err) });
      }
    })();
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  // Each command reports failures in `lastError` instead of throwing, so the
  // screen can show them. Returns undefined on failure.
  const run = useCallback(async <T>(fn: (c: RpcClient) => Promise<T>): Promise<T | undefined> => {
    if (!client.current) return undefined;
    try {
      setLastError(null);
      return await fn(client.current);
    } catch (err) {
      setLastError(errorText(err));
      return undefined;
    }
  }, []);

  const createRoom = useCallback((name: string) => run((c) => c.request('CREATE_ROOM', { name })), [run]);
  const joinRoom = useCallback(
    (inviteCode: string) => run((c) => c.request('JOIN_ROOM', { inviteCode })),
    [run],
  );
  const sendMessage = useCallback(
    (roomId: string, text: string) => run((c) => c.request('SEND_MESSAGE', { roomId, text })),
    [run],
  );

  return { session, rooms, lastError, createRoom, joinRoom, sendMessage };
}
