import type { AgentPubKeyB64, DnaHashB64 } from '@holochain/client';
import type { AppletId, ViewArea } from '@theweave/api';
import { writable, type Readable } from '@holochain-open-dev/stores';

import {
  MAX_GAME_NAME,
  parseLiveSignal,
  type LiveSignal,
  type StreamCodec,
} from './live-signal.js';
import { VIDEO_KIND } from './packet.js';

const TICK_MS = 1000;
const ANNOUNCE_MS = 3000;
/** A stream that nobody announced for this long is over. */
const FORGET_MS = 11_000;
/** A place is free again when the viewer it was kept for does not connect. */
const ADMITTED_MS = 30_000;
const ASK_AGAIN_MS = 4000;
const ANSWER_MS = 20_000;
/** As many as the helper serves (`MAX_VIEWERS` in services/realtime-helper/src/stream.rs). */
export const MAX_VIEWERS = 3;

export interface Viewer {
  agent: AgentPubKeyB64;
  path?: 'direct' | 'relay';
  rttMs?: number;
}

export interface LiveStream {
  agent: AgentPubKeyB64;
  stream: string;
  game: string;
  codec: StreamCodec;
  full: boolean;
}

export type WatchPhase = 'asking' | 'connecting' | 'playing' | 'ended';

export interface LivestreamState {
  /** My own stream. */
  mine: { group: DnaHashB64; appletId: AppletId; game: string; viewers: Viewer[] } | undefined;
  /** The streams of the others, for each group. */
  streams: Record<DnaHashB64, LiveStream[]>;
  watching:
    | { group: DnaHashB64; from: LiveStream; phase: WatchPhase; ending?: WatchEnding }
    | undefined;
}

export type WatchEnding = 'over' | 'full' | 'no-answer' | 'lost';

export interface StreamSession {
  sessionId: string;
  endpoint: { id: string; address: string };
  port: Pick<MessagePort, 'postMessage' | 'close' | 'onmessage'>;
}

export interface Capture {
  readonly codec: StreamCodec;
  takeSecrets(areas: ViewArea[]): void;
  stop(): void;
}

export interface Player {
  take(packet: Uint8Array): void;
  close(): void;
}

export interface LivestreamDeps<P extends Player = Player> {
  myPubKey(group: DnaHashB64): Promise<AgentPubKeyB64>;
  send(group: DnaHashB64, content: string, to: AgentPubKeyB64[]): Promise<void>;
  onlinePeers(group: DnaHashB64): AgentPubKeyB64[];
  openSession(
    op: 'publish' | 'watch',
    args: { agent: AgentPubKeyB64; stream: string },
  ): Promise<StreamSession>;
  call(op: 'admit' | 'evict' | 'connect' | 'close', args: Record<string, string>): Promise<unknown>;
  capture(
    appletId: AppletId,
    onPacket: (packet: Uint8Array) => void,
    onEnd: (reason?: string) => void,
  ): Promise<Capture>;
  /** Tells the game that it is streamed. False when the game is no longer open. */
  tellGame(appletId: AppletId, live: boolean): boolean;
  createPlayer(codec: StreamCodec, onFirstPicture: () => void): P;
  onMyStreamEnded(reason?: string): void;
  newId(): string;
  now(): number;
}

interface Mine {
  group: DnaHashB64;
  appletId: AppletId;
  game: string;
  stream: string;
  capture: Capture;
  session: StreamSession;
  admitted: Map<AgentPubKeyB64, number>;
  viewers: Viewer[];
  announcedAt: number;
}

interface Watching<P> {
  group: DnaHashB64;
  from: LiveStream;
  phase: WatchPhase;
  ending?: WatchEnding;
  session?: StreamSession;
  player?: P;
  startedAt: number;
  askedAt: number;
}

/**
 * Livestreams of games between the members of a party. I can stream one game
 * and watch one stream at a time. Signals of the party's foyer say who is
 * live and who may watch; the video goes over MoQ, straight to each viewer.
 */
export class LivestreamStore<P extends Player = Player> {
  private readonly heard = new Map<
    DnaHashB64,
    Map<AgentPubKeyB64, LiveStream & { heardAt: number }>
  >();
  private readonly _state = writable<LivestreamState>({
    mine: undefined,
    streams: {},
    watching: undefined,
  });
  readonly state: Readable<LivestreamState> = this._state;
  private mine: Mine | undefined;
  private starting = false;
  private watchingNow: Watching<P> | undefined;
  private lastState = '';

  constructor(private readonly deps: LivestreamDeps<P>) {
    setInterval(() => this.tick(), TICK_MS);
  }

  /** Call it straight from the person's click. */
  async goLive(group: DnaHashB64, appletId: AppletId, name: string): Promise<void> {
    if (this.starting) return;
    this.stopLive();
    this.starting = true;
    const game = name.slice(0, MAX_GAME_NAME);
    const stream = this.deps.newId();
    let session: StreamSession | undefined;
    let capture: Capture | undefined;
    let ended: { reason?: string } | undefined;
    try {
      capture = await this.deps.capture(
        appletId,
        (packet) => session?.port.postMessage([VIDEO_KIND, packet]),
        (reason) => {
          ended = { reason };
          if (this.mine?.stream !== stream) return;
          this.stopLive();
          this.deps.onMyStreamEnded(reason);
        },
      );
      const agent = await this.deps.myPubKey(group);
      session = await this.deps.openSession('publish', { agent, stream });
      if (ended) throw new Error(ended.reason ?? 'The game was closed');
    } catch (e) {
      capture?.stop();
      if (session) this.closeSession(session);
      throw e;
    } finally {
      this.starting = false;
    }
    const mine: Mine = {
      group,
      appletId,
      game,
      stream,
      capture,
      session,
      admitted: new Map(),
      viewers: [],
      announcedAt: 0,
    };
    this.mine = mine;
    session.port.onmessage = ({ data }) => this.onMyEvent(mine, data);
    this.tick();
  }

  stopLive(): void {
    const { mine } = this;
    if (!mine) return;
    this.mine = undefined;
    mine.capture.stop();
    this.deps.tellGame(mine.appletId, false);
    this.closeSession(mine.session);
    this.send(mine.group, { type: 'end', stream: mine.stream }, this.deps.onlinePeers(mine.group));
    this.publish();
  }

  async watch(group: DnaHashB64, agent: AgentPubKeyB64): Promise<void> {
    const from = this.heard.get(group)?.get(agent);
    if (!from) return;
    this.stopWatching();
    const now = this.deps.now();
    const watching: Watching<P> = { group, from, phase: 'asking', startedAt: now, askedAt: now };
    this.watchingNow = watching;
    this.publish();
    let session: StreamSession;
    try {
      const me = await this.deps.myPubKey(group);
      session = await this.deps.openSession('watch', { agent: me, stream: from.stream });
    } catch (e) {
      if (this.watchingNow === watching) this.stopWatching();
      throw e;
    }
    if (this.watchingNow !== watching) return this.closeSession(session);
    watching.session = session;
    session.port.onmessage = ({ data }) => this.onWatchEvent(watching, data);
    this.ask(watching);
  }

  stopWatching(): void {
    const watching = this.watchingNow;
    if (!watching) return;
    this.watchingNow = undefined;
    this.release(watching);
    this.publish();
  }

  /** The player of the stream that I watch, for the view that shows it. */
  get player(): P | undefined {
    return this.watchingNow?.player;
  }

  /** A signal of a party member. Holochain vouches for who sent it. */
  receive(group: DnaHashB64, from: AgentPubKeyB64, content: string): void {
    const signal = parseLiveSignal(content);
    if (!signal) return;
    switch (signal.type) {
      case 'live': {
        const { stream, game, codec, full } = signal;
        const streams = this.heard.get(group) ?? new Map();
        streams.set(from, { agent: from, stream, game, codec, full, heardAt: this.deps.now() });
        this.heard.set(group, streams);
        break;
      }
      case 'end':
        if (this.heard.get(group)?.get(from)?.stream === signal.stream) {
          this.heard.get(group)!.delete(from);
        }
        if (this.isWatching(from, signal.stream)) this.endWatching('over');
        break;
      case 'watch':
        void this.admit(group, from, signal.stream, signal.key);
        break;
      case 'admit':
        this.connect(from, signal);
        break;
      case 'refuse':
        if (this.isWatching(from, signal.stream)) this.endWatching('full');
        break;
    }
    this.publish();
  }

  /** The game reports what its viewers must not see. */
  takeSecrets(appletId: AppletId, areas: ViewArea[]): void {
    if (this.mine?.appletId === appletId) this.mine.capture.takeSecrets(areas);
  }

  /** I blocked this member: they stop seeing my stream, and I theirs. */
  forgetMember(agent: AgentPubKeyB64): void {
    const { mine } = this;
    if (mine?.admitted.has(agent)) this.evict(mine, agent);
    if (this.watchingNow?.from.agent === agent) this.stopWatching();
    for (const streams of this.heard.values()) streams.delete(agent);
    this.publish();
  }

  forgetGroup(group: DnaHashB64): void {
    if (this.mine?.group === group) this.stopLive();
    if (this.watchingNow?.group === group) this.stopWatching();
    this.heard.delete(group);
    this.publish();
  }

  private tick(): void {
    const now = this.deps.now();
    const { mine } = this;
    if (mine) {
      if (!this.deps.tellGame(mine.appletId, true)) {
        this.stopLive();
        this.deps.onMyStreamEnded();
      } else if (now - mine.announcedAt >= ANNOUNCE_MS) {
        this.announce(mine);
      }
    }
    for (const streams of this.heard.values()) {
      for (const [agent, { heardAt }] of streams) {
        if (now - heardAt > FORGET_MS) streams.delete(agent);
      }
    }
    const watching = this.watchingNow;
    if (watching?.phase === 'asking') {
      if (now - watching.startedAt > ANSWER_MS) this.endWatching('no-answer');
      else if (watching.session && now - watching.askedAt >= ASK_AGAIN_MS) this.ask(watching);
    }
    this.publish();
  }

  private announce(mine: Mine): void {
    mine.announcedAt = this.deps.now();
    const { stream, game, capture, admitted, group } = mine;
    const full = admitted.size >= MAX_VIEWERS;
    this.send(
      group,
      { type: 'live', stream, game, codec: capture.codec, full },
      this.deps.onlinePeers(group),
    );
  }

  private async admit(
    group: DnaHashB64,
    agent: AgentPubKeyB64,
    stream: string,
    key: string,
  ): Promise<void> {
    const { mine } = this;
    if (!mine || mine.group !== group || mine.stream !== stream) return;
    if (!mine.admitted.has(agent) && mine.admitted.size >= MAX_VIEWERS) {
      return this.send(group, { type: 'refuse', stream }, [agent]);
    }
    mine.admitted.set(agent, this.deps.now());
    try {
      await this.deps.call('admit', { sessionId: mine.session.sessionId, agent, key });
    } catch (e) {
      mine.admitted.delete(agent);
      console.warn('[livestream] Admitting a viewer failed', e);
      return this.send(group, { type: 'refuse', stream }, [agent]);
    }
    const { id, address } = mine.session.endpoint;
    this.send(group, { type: 'admit', stream, key: id, address }, [agent]);
  }

  private evict(mine: Mine, agent: AgentPubKeyB64): void {
    mine.admitted.delete(agent);
    this.deps
      .call('evict', { sessionId: mine.session.sessionId, agent })
      .catch((e) => console.warn('[livestream] Removing a viewer failed', e));
  }

  private onMyEvent(mine: Mine, data: unknown): void {
    if (this.mine !== mine) return;
    const event = data as { event?: string; state?: string; reason?: string; viewers?: Viewer[] };
    if (event.event === 'state' && event.state === 'closed') {
      this.stopLive();
      this.deps.onMyStreamEnded(event.reason);
    } else if (event.event === 'viewers' && event.viewers) {
      const before = new Set(mine.viewers.map((v) => v.agent));
      const connected = new Set(event.viewers.map((v) => v.agent));
      mine.viewers = event.viewers.map(({ agent, path, rttMs }) => ({ agent, path, rttMs }));
      for (const [agent, at] of mine.admitted) {
        if (connected.has(agent)) continue;
        // One who left has given up the place already.
        if (before.has(agent)) mine.admitted.delete(agent);
        else if (this.deps.now() - at > ADMITTED_MS) this.evict(mine, agent);
      }
      this.publish();
    }
  }

  private isWatching(agent: AgentPubKeyB64, stream: string): boolean {
    const watching = this.watchingNow;
    return watching?.from.agent === agent && watching.from.stream === stream;
  }

  private ask(watching: Watching<P>): void {
    watching.askedAt = this.deps.now();
    const { stream, agent } = watching.from;
    this.send(watching.group, { type: 'watch', stream, key: watching.session!.endpoint.id }, [
      agent,
    ]);
  }

  private connect(
    from: AgentPubKeyB64,
    { stream, key, address }: Extract<LiveSignal, { type: 'admit' }>,
  ): void {
    const watching = this.watchingNow;
    if (!this.isWatching(from, stream) || watching?.phase !== 'asking' || !watching.session) return;
    watching.phase = 'connecting';
    watching.player = this.deps.createPlayer(watching.from.codec, () => {
      if (watching.phase === 'connecting') watching.phase = 'playing';
      this.publish();
    });
    this.deps
      .call('connect', { sessionId: watching.session.sessionId, agent: from, key, address })
      .catch((e) => {
        console.warn('[livestream] Connecting failed', e);
        if (this.watchingNow === watching) this.endWatching('lost');
      });
  }

  private onWatchEvent(watching: Watching<P>, data: unknown): void {
    if (this.watchingNow !== watching) return;
    if (Array.isArray(data)) {
      if (data[0] === VIDEO_KIND) watching.player?.take(data[1] as Uint8Array);
      return;
    }
    const event = data as { event?: string; state?: string };
    if (event.event === 'state' && event.state === 'closed') this.endWatching('lost');
  }

  /** Keeps the view open, so that it can say why the stream ended. */
  private endWatching(ending: WatchEnding): void {
    const watching = this.watchingNow;
    if (!watching) return;
    if (watching.phase === 'ended') {
      // The video connection often closes before the streamer's goodbye arrives.
      if (watching.ending === 'lost' && ending === 'over') watching.ending = ending;
      return;
    }
    watching.phase = 'ended';
    watching.ending = ending;
    this.release(watching);
    this.publish();
  }

  private release(watching: Watching<P>): void {
    watching.player?.close();
    watching.player = undefined;
    if (watching.session) this.closeSession(watching.session);
    watching.session = undefined;
  }

  private closeSession({ sessionId, port }: StreamSession): void {
    port.onmessage = null;
    this.deps
      .call('close', { sessionId })
      .catch((e) => console.warn('[livestream] Closing a session failed', e))
      .finally(() => port.close());
  }

  private send(group: DnaHashB64, signal: LiveSignal, to: AgentPubKeyB64[]): void {
    if (to.length === 0) return;
    this.deps
      .send(group, JSON.stringify(signal), to)
      .catch((e) => console.warn('[livestream] Sending a signal failed', e));
  }

  private publish(): void {
    const { mine, watchingNow: watching } = this;
    const streams: LivestreamState['streams'] = {};
    for (const [group, heard] of this.heard) {
      streams[group] = [...heard.values()].map(({ heardAt: _, ...stream }) => stream);
    }
    const state: LivestreamState = {
      mine: mine && {
        group: mine.group,
        appletId: mine.appletId,
        game: mine.game,
        viewers: mine.viewers,
      },
      streams,
      watching: watching && {
        group: watching.group,
        from: watching.from,
        phase: watching.phase,
        ending: watching.ending,
      },
    };
    const serialized = JSON.stringify(state);
    if (serialized === this.lastState) return;
    this.lastState = serialized;
    this._state.set(state);
  }
}
