import { noise } from '@chainsafe/libp2p-noise';
import { yamux } from '@chainsafe/libp2p-yamux';
import { identify } from '@libp2p/identify';
import type { IAgentKeyStore, INodeModule, ITransport } from '@peerkit/api';
import {
  AgentKeyPair,
  PeerkitNodeBuilder,
  type PeerkitNode,
  type PeerkitNodeTransportFactory,
} from '@peerkit/peerkit';
import { TransportLibp2p } from '@peerkit/transport-libp2p-core';
import { createLibp2p } from 'libp2p';

import { agentBelongsTo, proveAgent } from './identity.js';
import type { PartyLink, PlayerId } from './party-link.js';
import { PartyTransport, playerAddress, playerAt } from './party-transport.js';
import { decodeSignal, encodeSignal } from './signals.js';

/** Finds players who were offline, or whose connection broke, again. */
const HELLO_INTERVAL_MS = 5000;
const DIAL_TIMEOUT_MS = 20_000;
const IDENTIFY_TIMEOUT_MS = 5000;

/** The STUN servers that Peerkit uses by default. */
export const DEFAULT_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'stun:stun.services.mozilla.com:3478' },
];

export interface PeerkitPartyOptions {
  link: PartyLink;
  /** STUN and TURN servers. Asked for each new connection. */
  iceServers?(): Promise<RTCIceServer[]>;
  /** Keeps this player's Peerkit key. Without it, each visit makes a new one. */
  keyStore?: IAgentKeyStore;
  /** Peerkit modules, such as its data sync. */
  modules?: INodeModule[];
  helloIntervalMs?: number;
}

type MessageListener = (from: PlayerId, data: Uint8Array) => void;
type PlayersListener = (players: PlayerId[]) => void;

/** A Peerkit network between the players of a party who have the game open. */
export class PeerkitParty {
  /** Peerkit itself, for its streams, its modules and everything else it does. */
  node!: PeerkitNode;

  private readonly playerOf = new Map<string, PlayerId>();
  private readonly identified = new Map<string, () => void>();
  private readonly dialing = new Set<string>();
  /** The peers that finished Peerkit's access handshake. */
  private readonly ready = new Set<string>();
  private readonly messageListeners = new Set<MessageListener>();
  private readonly playersListeners = new Set<PlayersListener>();
  private readonly cleanup: (() => void)[] = [];

  private constructor(private readonly options: PeerkitPartyOptions) {}

  static async join(options: PeerkitPartyOptions): Promise<PeerkitParty> {
    const party = new PeerkitParty(options);
    await party.start();
    return party;
  }

  get me(): PlayerId {
    return this.options.link.me;
  }

  /** The other players that are connected now. */
  get players(): PlayerId[] {
    return [...new Set([...this.ready].map((peer) => this.playerOf.get(peer)!))];
  }

  /** Calls the listener now and at each change. Returns a function that stops it. */
  onPlayers(listener: PlayersListener): () => void {
    this.playersListeners.add(listener);
    listener(this.players);
    return () => this.playersListeners.delete(listener);
  }

  /** `from` is proven by the hub's party link, not claimed by the sender. */
  onMessage(listener: MessageListener): () => void {
    this.messageListeners.add(listener);
    return () => this.messageListeners.delete(listener);
  }

  /**
   * Sends to players, or to everyone who is connected. Messages from one player
   * to another arrive in order. A player who is not connected misses it.
   */
  async send(data: Uint8Array, to: PlayerId[] = this.players): Promise<void> {
    const peers = [...this.ready].filter((peer) => to.includes(this.playerOf.get(peer)!));
    await Promise.allSettled(peers.map((peer) => this.node.transport.send(peer, data)));
  }

  async leave(): Promise<void> {
    for (const stop of this.cleanup.splice(0)) stop();
    await this.node.shutDown();
  }

  private async start(): Promise<void> {
    const { link, keyStore = memoryKeyStore(), modules = [] } = this.options;
    const keys = await AgentKeyPair.load_or_create(keyStore);
    const builder = new PeerkitNodeBuilder({
      agentKeyStore: keyStore,
      networkAccessHandler: async () => true,
      messageHandler: async () => {},
    })
      .withNetworkAccessBytes(proveAgent(keys, link.me))
      .withTransportFactory(this.createTransport);
    for (const module of modules) builder.withModule(module);
    this.node = await builder.build();

    this.cleanup.push(link.onMessage((data) => this.onSignal(data)));
    const hello = (): void => this.sayHello(true);
    const timer = setInterval(hello, this.options.helloIntervalMs ?? HELLO_INTERVAL_MS);
    this.cleanup.push(() => clearInterval(timer));
    hello();
  }

  private createTransport: PeerkitNodeTransportFactory = async (options): Promise<ITransport> => {
    const { link, iceServers = async () => DEFAULT_ICE_SERVERS } = this.options;
    const libp2p = await createLibp2p({
      start: false,
      addresses: { listen: [playerAddress(link.me)] },
      transports: [
        (components: ConstructorParameters<typeof PartyTransport>[0]) =>
          new PartyTransport(components, { link, iceServers }),
      ],
      connectionEncrypters: [noise()],
      streamMuxers: [yamux()],
      services: { identify: identify() },
      // The only addresses are players of the party.
      connectionGater: { denyDialMultiaddr: () => false },
    });
    libp2p.addEventListener('connection:open', ({ detail }) => {
      const player = playerAt(detail.remoteAddr);
      const peer = detail.remotePeer.toString();
      if (!player) return;
      this.playerOf.set(peer, player);
      this.identified.get(peer)?.();
    });
    const transport = new TransportLibp2p(libp2p, {
      ...options,
      dialTimeoutMs: DIAL_TIMEOUT_MS,
      networkAccessHandler: async (peer, bytes) => {
        const player = await this.identify(peer);
        return agentBelongsTo(bytes, player) && options.networkAccessHandler(peer, bytes);
      },
      messageHandler: async (peer, message, from) => {
        const player = this.playerOf.get(peer);
        if (player) for (const listener of this.messageListeners) listener(player, message);
        await options.messageHandler(peer, message, from);
      },
      peerConnectedCallback: async (peer, from) => {
        this.ready.add(peer);
        await options.peerConnectedCallback(peer, from);
        this.tellPlayers();
      },
      peerDisconnectedCallback: async (peer) => {
        this.ready.delete(peer);
        this.playerOf.delete(peer);
        await options.peerDisconnectedCallback?.(peer);
        this.tellPlayers();
      },
    });
    await libp2p.start();
    return transport;
  };

  private onSignal(data: Uint8Array): void {
    const signal = decodeSignal(data);
    if (signal?.kind !== 'hello') return;
    const mine = this.node.transport.getNodeId();
    if (signal.peer === mine) return;
    if (this.node.transport.isConnected(signal.peer) || this.dialing.has(signal.peer)) return;
    // Both sides hear of each other, so one rule decides who dials.
    if (mine < signal.peer) void this.dial(signal.from, signal.peer);
    else if (signal.reply) this.sayHello(false, signal.from);
  }

  private async dial(player: PlayerId, peer: string): Promise<void> {
    this.dialing.add(peer);
    try {
      await this.node.transport.connect([playerAddress(player, peer)]);
    } catch (e) {
      console.warn('[peerkit] Could not connect to a player; the next hello tries again', e);
    } finally {
      this.dialing.delete(peer);
    }
  }

  private sayHello(reply: boolean, to?: PlayerId): void {
    const { link } = this.options;
    const peer = this.node.transport.getNodeId();
    link
      .send(encodeSignal({ kind: 'hello', from: link.me, peer, reply }), to)
      .catch((e) => console.warn('[peerkit] The party cannot be reached', e));
  }

  /** The player of a peer. The handshake can start before libp2p reports the connection. */
  private async identify(peer: string): Promise<PlayerId> {
    if (!this.playerOf.has(peer)) {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Unknown player')), IDENTIFY_TIMEOUT_MS);
        this.identified.set(peer, () => {
          clearTimeout(timer);
          resolve();
        });
      }).finally(() => this.identified.delete(peer));
    }
    return this.playerOf.get(peer)!;
  }

  private tellPlayers(): void {
    const players = this.players;
    for (const listener of this.playersListeners) listener(players);
  }
}

function memoryKeyStore(): IAgentKeyStore {
  let key: Uint8Array | undefined;
  return {
    loadKey: async () => key,
    storeKey: async (k) => {
      key = k;
    },
  };
}
