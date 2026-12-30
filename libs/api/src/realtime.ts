// Direct connections between two players (experimental). The facade of the
// host service `realtime`: the hub runs the MoQ connection and checks who the
// other player is. The game never sees or names a network address.

import { RealtimeChannel } from './realtime-channel.js';
import { callService, isRecord, type ServiceTransport } from './services.js';

export const REALTIME_SERVICE = 'realtime';

export interface RealtimeOpenOptions {
  /** A name that both players use for the match, 1 to 64 of `A-Z a-z 0-9 . _ : -`. */
  match: string;
  /** Hide this player's IP address from the other player, at the cost of delay. */
  relayOnly?: boolean;
}

/** @experimental The shape can change before it is stable. */
export interface RealtimeSession {
  /**
   * Signed text to pass to the other player through Holochain. It is valid for
   * ten minutes, in this game and match only.
   */
  readonly offer: string;
  /** This player's AgentPubKey (base64) in the game's DNA, as the offer states it. */
  readonly agent: string;
  /**
   * Connects to the player who made the offer. Resolves with their AgentPubKey
   * once the hub has verified it; both players must call it. Follow the
   * channel's state for the connection itself.
   */
  connect(offer: string): Promise<{ agent: string }>;
  /** The data side, for use in this page. */
  channel(): RealtimeChannel;
  /**
   * The data side, to transfer to a Web Worker that builds its own
   * `RealtimeChannel` from it. Use this or `channel()`, not both.
   */
  takePort(): MessagePort;
  close(): Promise<void>;
}

/** @experimental The shape can change before it is stable. */
export interface RealtimeApi {
  open(options: RealtimeOpenOptions): Promise<RealtimeSession>;
}

export function createRealtimeApi(transport: ServiceTransport): RealtimeApi {
  return {
    open: async (options) => {
      const { result, ports } = await transport.call({
        service: REALTIME_SERVICE,
        op: 'open',
        args: options,
      });
      const port = ports[0];
      if (
        !isRecord(result) ||
        typeof result.sessionId !== 'string' ||
        typeof result.offer !== 'string' ||
        typeof result.agent !== 'string' ||
        !port
      ) {
        throw new Error('Bad realtime open reply');
      }
      return session(transport, result.sessionId, result.offer, result.agent, port);
    },
  };
}

function session(
  transport: ServiceTransport,
  sessionId: string,
  offer: string,
  agent: string,
  port: MessagePort,
): RealtimeSession {
  let channel: RealtimeChannel | undefined;
  let taken = false;
  return {
    offer,
    agent,
    connect: async (theirOffer) => {
      const args = { sessionId, offer: theirOffer };
      const reply = await callService(transport, REALTIME_SERVICE, 'connect', args);
      if (!isRecord(reply) || typeof reply.agent !== 'string') {
        throw new Error('Bad realtime connect reply');
      }
      return { agent: reply.agent };
    },
    channel: () => {
      if (taken) throw new Error('The port was taken');
      channel ??= new RealtimeChannel(port);
      return channel;
    },
    takePort: () => {
      if (channel || taken) throw new Error('The port is already in use');
      taken = true;
      return port;
    },
    close: async () => {
      await callService(transport, REALTIME_SERVICE, 'close', { sessionId });
    },
  };
}
