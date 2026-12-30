/** A player of the party, as the hub names them: an AgentPubKey in base64. */
export type PlayerId = string;

/**
 * The hub's slow path between the players of a party. It only has to carry the
 * few messages that set a connection up. It must deliver a message to nobody
 * but the players it is addressed to, because the proof of who a player is
 * rests on that. It need not tell who sent a message.
 */
export interface PartyLink {
  readonly me: PlayerId;
  /** Sends to one player, or to every other player who is online. */
  send(data: Uint8Array, to?: PlayerId): Promise<void>;
  /** Returns a function that stops listening. */
  onMessage(listener: (data: Uint8Array) => void): () => void;
}
