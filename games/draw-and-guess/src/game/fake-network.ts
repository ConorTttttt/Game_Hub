import type { Link, Peer, PlayerId } from './link';

export interface FakeNetworkOptions {
  delayMs?: () => number;
  loses?: (from: PlayerId, to: PlayerId, data: Uint8Array) => boolean;
}

/** Players in one page, for tests and for trying the game out. */
export class FakeNetwork {
  private readonly players = new Map<PlayerId, { peer: Peer; callbacks: Set<Callback> }>();
  private readonly cut = new Set<PlayerId>();

  constructor(
    private readonly later: (run: () => void, ms: number) => void,
    private readonly options: FakeNetworkOptions = {},
  ) {}

  /** Joining again with the same id is what a reloaded page does. */
  join(peer: Peer): Link {
    const callbacks = new Set<Callback>();
    this.players.set(peer.id, { peer, callbacks });
    return {
      me: peer,
      peers: () => [...this.players.values()].map((p) => p.peer).filter((p) => p.id !== peer.id),
      onMessage: (callback) => callbacks.add(callback),
      send: (to, data) => {
        if (this.players.get(peer.id)?.callbacks !== callbacks) return;
        for (const id of to) {
          if (this.options.loses?.(peer.id, id, data)) continue;
          this.later(() => {
            if (this.cut.has(peer.id) || this.cut.has(id)) return;
            this.players.get(id)?.callbacks.forEach((callback) => callback(peer.id, data));
          }, this.options.delayMs?.() ?? 0);
        }
      },
    };
  }

  setOnline(id: PlayerId, online: boolean): void {
    if (online) this.cut.delete(id);
    else this.cut.add(id);
  }
}

type Callback = (from: PlayerId, data: Uint8Array) => void;
