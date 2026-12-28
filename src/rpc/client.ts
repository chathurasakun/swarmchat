// UI-side RPC client. Wraps a bare-rpc session over any duplex stream (the
// worklet IPC in the app, an in-memory pair in tests) with typed helpers.
import RPC from 'bare-rpc';
import b4a from 'b4a';

import {
  CommandIds,
  EventIds,
  type CommandMap,
  type CommandName,
  type EventMap,
  type EventName,
} from './contract';

type AnyEvent = { [K in EventName]: { name: K; payload: EventMap[K] } }[EventName];
export type EventListener = (event: AnyEvent) => void;

const eventNames = new Map<number, EventName>(
  (Object.entries(EventIds) as [EventName, number][]).map(([name, id]) => [id, name]),
);

export class RpcClient {
  private rpc: RPC;
  private listeners = new Set<EventListener>();

  constructor(stream: ConstructorParameters<typeof RPC>[0]) {
    // Incoming traffic from the worklet is events only (spec §7).
    this.rpc = new RPC(stream, (req) => {
      const name = eventNames.get(req.command);
      if (!name) return;
      const payload = req.data && req.data.byteLength ? JSON.parse(b4a.toString(req.data)) : {};
      for (const listener of this.listeners) listener({ name, payload } as AnyEvent);
    });
  }

  async request<C extends CommandName>(
    command: C,
    payload: CommandMap[C]['req'],
  ): Promise<CommandMap[C]['res']> {
    const req = this.rpc.request(CommandIds[command]);
    req.send(JSON.stringify(payload));
    const reply = await req.reply('utf8');
    return JSON.parse((reply as string) || '{}');
  }

  /** Subscribe to worklet events. Returns an unsubscribe function. */
  onEvent(listener: EventListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}
