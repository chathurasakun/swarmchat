// Single source of truth for the React Native <-> worklet contract (spec §7).
// Command and event IDs come from shared/rpc-commands.json so the Bare
// backend and the app can never disagree on them.
import ids from '../../shared/rpc-commands.json';

// Not named `Commands`: React Native's codegen Babel plugin reserves that export.
export const CommandIds = ids.commands;
export const EventIds = ids.events;

export type CommandName = keyof typeof CommandIds;
export type EventName = keyof typeof EventIds;

export type RoomStatus = 'searching' | 'connected' | 'offline';

export type Message = {
  id: string;
  roomId: string;
  authorKey: string;
  authorName: string;
  text: string;
  ts: number;
  seq: number;
  mine: boolean;
};

export type Room = {
  roomId: string;
  name: string;
  inviteCode: string;
  lastMessage?: Message;
  peers: number;
  status: RoomStatus;
};

/** Request and response payload types for each command. */
export type CommandMap = {
  INIT: { req: { seed: string; name: string }; res: { publicKey: string } };
  CREATE_ROOM: { req: { name: string }; res: { roomId: string; inviteCode: string } };
  JOIN_ROOM: { req: { inviteCode: string }; res: { roomId: string } };
  LEAVE_ROOM: { req: { roomId: string }; res: { ok: boolean } };
  SEND_MESSAGE: { req: { roomId: string; text: string }; res: { id: string; ts: number } };
  LOAD_HISTORY: {
    req: { roomId: string; before?: number; limit: number };
    res: { messages: Message[] };
  };
  SET_TYPING: { req: { roomId: string; typing: boolean }; res: { ok: boolean } };
  LIST_ROOMS: { req: Record<string, never>; res: { rooms: Room[] } };
};

/** Payload types for each event the worklet emits. */
export type EventMap = {
  PEER_JOINED: { roomId: string; peerKey: string; name: string };
  PEER_LEFT: { roomId: string; peerKey: string };
  MESSAGE: { roomId: string; message: Message };
  TYPING: { roomId: string; peerKey: string; typing: boolean };
  ROOM_STATUS: { roomId: string; status: RoomStatus; peers: number };
  ERROR: { code: string; message: string; roomId?: string };
};

// Compile-time check that every command ID has a payload type and vice versa.
type Exact<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never;
const _commandsMatch: Exact<CommandName, keyof CommandMap> = true;
const _eventsMatch: Exact<EventName, keyof EventMap> = true;
void _commandsMatch;
void _eventsMatch;
