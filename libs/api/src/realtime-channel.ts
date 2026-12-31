// The data side of a realtime session. It needs nothing but a MessagePort, so
// a game can use it in the page or in a Web Worker.

export type RealtimeState = 'connecting' | 'connected' | 'reconnecting' | 'closed';

/** Unreliable packets are dropped, never delayed. Reliable ones arrive in order. */
export type RealtimeLane = 'unreliable' | 'reliable';

export const REALTIME_MAX_BYTES: Readonly<Record<RealtimeLane, number>> = {
  unreliable: 1024,
  reliable: 4096,
};

export interface RealtimeStats {
  /** The connection's own round-trip time. Undefined until it is measured. */
  rttMs?: number;
  /** `relay`: no direct path was found, so packets pass through the hub's relay. */
  path?: 'direct' | 'relay';
  packetsSent: number;
  packetsLost: number;
}

export interface RealtimeChannelEvents {
  message: (data: Uint8Array, lane: RealtimeLane) => void;
  state: (state: RealtimeState, reason?: string) => void;
  stats: (stats: RealtimeStats) => void;
  /** A packet was refused (too large, or too many). The connection goes on. */
  error: (message: string) => void;
}

const LANE_KIND: Record<RealtimeLane, number> = { unreliable: 1, reliable: 2 };

/** What the host posts besides packets. */
type HostEvent =
  | { event: 'state'; state: RealtimeState; reason?: string | null }
  | ({ event: 'stats' } & RealtimeStats)
  | { event: 'error'; message: string };

type Listeners = { [K in keyof RealtimeChannelEvents]: Set<RealtimeChannelEvents[K]> };

/** @experimental The shape can change before it is stable. */
export class RealtimeChannel {
  private currentState: RealtimeState = 'connecting';
  private latestStats: RealtimeStats = { packetsSent: 0, packetsLost: 0 };
  private readonly listeners: Listeners = {
    message: new Set(),
    state: new Set(),
    stats: new Set(),
    error: new Set(),
  };

  constructor(private readonly port: MessagePort) {
    port.onmessage = (e: MessageEvent) => this.receive(e.data);
  }

  get state(): RealtimeState {
    return this.currentState;
  }

  /** Refreshed twice a second while connected. */
  get stats(): RealtimeStats {
    return this.latestStats;
  }

  /**
   * Sends a packet. Throws if it is too large for the lane. Packets that are
   * sent before the state is `connected` may be lost.
   */
  send(data: Uint8Array, lane: RealtimeLane): void {
    if (data.byteLength > REALTIME_MAX_BYTES[lane]) {
      throw new RangeError(
        `A ${lane} packet has at most ${REALTIME_MAX_BYTES[lane]} bytes; got ${data.byteLength}`,
      );
    }
    this.port.postMessage([LANE_KIND[lane], data]);
  }

  on<K extends keyof RealtimeChannelEvents>(
    event: K,
    listener: RealtimeChannelEvents[K],
  ): () => void {
    this.listeners[event].add(listener);
    return () => this.listeners[event].delete(listener);
  }

  private receive(data: unknown): void {
    if (Array.isArray(data)) {
      const lane: RealtimeLane = data[0] === LANE_KIND.reliable ? 'reliable' : 'unreliable';
      this.listeners.message.forEach((l) => l(data[1] as Uint8Array, lane));
      return;
    }
    const event = data as HostEvent;
    switch (event.event) {
      case 'state':
        this.currentState = event.state;
        this.listeners.state.forEach((l) => l(event.state, event.reason ?? undefined));
        return;
      case 'stats': {
        const { rttMs, path, packetsSent, packetsLost } = event;
        const stats = { rttMs, path, packetsSent, packetsLost };
        this.latestStats = stats;
        this.listeners.stats.forEach((l) => l(stats));
        return;
      }
      case 'error':
        this.listeners.error.forEach((l) => l(event.message));
    }
  }
}
