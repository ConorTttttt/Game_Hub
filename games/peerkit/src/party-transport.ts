import { transportSymbol, serviceCapabilities } from '@libp2p/interface';
import type {
  ComponentLogger,
  Connection,
  CreateListenerOptions,
  DialTransportOptions,
  Listener,
  ListenerEvents,
  Logger,
  PeerId,
  Transport,
  Upgrader,
} from '@libp2p/interface';
import { CODE_MEMORY, CODE_P2P, multiaddr, type Multiaddr } from '@multiformats/multiaddr';
import { TypedEventEmitter } from 'main-event';

import { ChannelConnection } from './channel-connection.js';
import type { PartyLink, PlayerId } from './party-link.js';
import { decodeSignal, encodeSignal, type Signal } from './signals.js';

/** An unreachable STUN or TURN server must not hold up a connection. */
const GATHER_TIMEOUT_MS = 2500;
const ANSWER_TIMEOUT_MS = 20_000;
/** Offers from strangers must not pile connections up. */
const MAX_PENDING_ANSWERS = 32;

export interface PartyTransportOptions {
  link: PartyLink;
  iceServers(): Promise<RTCIceServer[]>;
}

interface Components {
  peerId: PeerId;
  logger: ComponentLogger;
}

/** The address of a player's peer. Only the party link gives it a meaning. */
export function playerAddress(player: PlayerId, peer?: string): string {
  return `/memory/${player}` + (peer ? `/p2p/${peer}` : '');
}

/**
 * A libp2p transport that connects two players of a party with WebRTC and swaps
 * the connection details over the party link, so that no relay server is needed
 * to find each other.
 *
 * Who the other player is follows from where the messages went. The offer goes
 * to one player only, so whoever answers it is that player. The answer carries
 * a secret and goes to the player whom the offer names, so whoever opens the
 * channel with that secret is that player.
 */
export class PartyTransport implements Transport {
  readonly [transportSymbol] = true as const;
  readonly [Symbol.toStringTag] = '@game-hub/party';
  readonly [serviceCapabilities] = ['@libp2p/transport'];

  private readonly log: Logger;
  private readonly waiting = new Map<string, (answer: Signal & { kind: 'answer' }) => void>();

  constructor(
    private readonly components: Components,
    private readonly options: PartyTransportOptions,
  ) {
    this.log = components.logger.forComponent('game-hub:party');
    options.link.onMessage((data) => {
      const signal = decodeSignal(data);
      if (signal?.kind === 'answer') this.waiting.get(signal.id)?.(signal);
    });
  }

  dialFilter = (addresses: Multiaddr[]): Multiaddr[] =>
    addresses.filter((a) => a.getComponents()[0]?.code === CODE_MEMORY);

  listenFilter = this.dialFilter;

  async dial(address: Multiaddr, { signal, upgrader }: DialTransportOptions): Promise<Connection> {
    const player = component(address, CODE_MEMORY);
    const peer = component(address, CODE_P2P);
    if (!player || !peer) throw new Error(`Not the address of a player: ${address}`);
    const { link } = this.options;
    const id = crypto.randomUUID();
    const pc = await this.open();
    try {
      const channel = binaryChannel(pc.createDataChannel('peerkit'));
      await pc.setLocalDescription(await pc.createOffer());
      const sdp = await gathered(pc);
      const answered = this.answer(id, signal);
      await link.send(
        encodeSignal({ kind: 'offer', from: link.me, id, toPeer: peer, sdp }),
        player,
      );
      const answer = await answered;
      await pc.setRemoteDescription({ type: 'answer', sdp: answer.sdp });
      await opened(channel, signal);
      channel.send(answer.secret);
      const wire = new ChannelConnection(pc, channel, {
        remoteAddr: address,
        direction: 'outbound',
        log: this.log.newScope(id),
      });
      return await upgrader.upgradeOutbound(wire, { signal });
    } catch (e) {
      pc.close();
      throw e;
    }
  }

  createListener({ upgrader }: CreateListenerOptions): Listener {
    return new PartyListener(this.options.link, (offer, stopped) =>
      this.accept(offer, upgrader, stopped),
    );
  }

  /** The other side of `dial`. */
  private async accept(
    offer: Signal & { kind: 'offer' },
    upgrader: Upgrader,
    stopped: AbortSignal,
  ): Promise<void> {
    // One player can run the game in two windows; the offer is for one of them.
    if (offer.toPeer !== this.components.peerId.toString()) return;
    const { link } = this.options;
    const signal = AbortSignal.any([stopped, AbortSignal.timeout(ANSWER_TIMEOUT_MS)]);
    const secret = crypto.randomUUID();
    const pc = await this.open();
    try {
      const incoming = new Promise<RTCDataChannel>((resolve) => {
        pc.ondatachannel = ({ channel }) => resolve(binaryChannel(channel));
      });
      await pc.setRemoteDescription({ type: 'offer', sdp: offer.sdp });
      await pc.setLocalDescription(await pc.createAnswer());
      const sdp = await gathered(pc);
      await link.send(
        encodeSignal({ kind: 'answer', from: link.me, id: offer.id, sdp, secret }),
        offer.from,
      );
      const channel = await abortable(incoming, signal);
      // The next message belongs to the connection, so it must take over the
      // channel in the same event that proves the secret.
      const wire = await abortable(
        new Promise<ChannelConnection>((resolve, reject) => {
          channel.onmessage = ({ data }: MessageEvent<unknown>) => {
            if (data !== secret) return reject(new Error('Wrong secret'));
            resolve(
              new ChannelConnection(pc, channel, {
                remoteAddr: multiaddr(playerAddress(offer.from)),
                direction: 'inbound',
                log: this.log.newScope(offer.id),
              }),
            );
          };
        }),
        signal,
      );
      await upgrader.upgradeInbound(wire, { signal });
    } catch (e) {
      pc.close();
      throw e;
    }
  }

  private async open(): Promise<RTCPeerConnection> {
    return new RTCPeerConnection({ iceServers: await this.options.iceServers() });
  }

  private answer(id: string, signal: AbortSignal): Promise<Signal & { kind: 'answer' }> {
    const answered = new Promise<Signal & { kind: 'answer' }>((resolve) => {
      this.waiting.set(id, resolve);
    });
    return abortable(answered, signal).finally(() => this.waiting.delete(id));
  }
}

class PartyListener extends TypedEventEmitter<ListenerEvents> implements Listener {
  private address: Multiaddr | undefined;
  private readonly stopped = new AbortController();
  private pending = 0;

  constructor(
    private readonly link: PartyLink,
    private readonly accept: (
      offer: Signal & { kind: 'offer' },
      stopped: AbortSignal,
    ) => Promise<void>,
  ) {
    super();
  }

  async listen(address: Multiaddr): Promise<void> {
    this.address = address;
    const stop = this.link.onMessage((data) => {
      const signal = decodeSignal(data);
      if (signal?.kind !== 'offer' || this.pending >= MAX_PENDING_ANSWERS) return;
      this.pending++;
      this.accept(signal, this.stopped.signal)
        .catch((e) => console.warn('[peerkit] A player could not connect', e))
        .finally(() => this.pending--);
    });
    this.stopped.signal.addEventListener('abort', stop);
    queueMicrotask(() => this.safeDispatchEvent('listening'));
  }

  getAddrs(): Multiaddr[] {
    return this.address ? [this.address] : [];
  }

  updateAnnounceAddrs(): void {}

  async close(): Promise<void> {
    this.stopped.abort();
    queueMicrotask(() => this.safeDispatchEvent('close'));
  }
}

/** The player whose peer is at an address, if the party link leads there. */
export function playerAt(address: Multiaddr): PlayerId | undefined {
  return component(address, CODE_MEMORY);
}

function component(address: Multiaddr, code: number): string | undefined {
  return address.getComponents().find((c) => c.code === code)?.value;
}

function binaryChannel(channel: RTCDataChannel): RTCDataChannel {
  channel.binaryType = 'arraybuffer';
  return channel;
}

async function opened(channel: RTCDataChannel, signal: AbortSignal): Promise<void> {
  if (channel.readyState === 'open') return;
  await abortable(
    new Promise<void>((resolve, reject) => {
      channel.onopen = () => resolve();
      channel.onclose = () => reject(new Error('The channel closed before it opened'));
    }),
    signal,
  );
}

/** The local description, once the ways to reach me are known or after a short wait. */
async function gathered(pc: RTCPeerConnection): Promise<string> {
  if (pc.iceGatheringState !== 'complete') {
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, GATHER_TIMEOUT_MS);
      pc.addEventListener('icegatheringstatechange', () => {
        if (pc.iceGatheringState !== 'complete') return;
        clearTimeout(timer);
        resolve();
      });
    });
  }
  return pc.localDescription?.sdp ?? '';
}

function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = (): void => reject(signal.reason);
    if (signal.aborted) return abort();
    signal.addEventListener('abort', abort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}
