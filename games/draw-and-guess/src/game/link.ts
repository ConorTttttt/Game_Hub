/** Whatever id the network knows a player by. */
export type PlayerId = string;

export interface Peer {
  id: PlayerId;
  /** Empty while the network does not know it. */
  name: string;
}

/**
 * All that the game needs from a network.
 *
 * Messages may be lost, repeated or arrive out of order. The `from` of a message must be vouched
 * for by the network, because the rules depend on who said something.
 */
export interface Link {
  readonly me: Peer;
  /** The other players who may be reachable. Naming someone who is away does no harm. */
  peers(): Peer[];
  send(to: PlayerId[], data: Uint8Array): void;
  onMessage(callback: (from: PlayerId, data: Uint8Array) => void): void;
}
