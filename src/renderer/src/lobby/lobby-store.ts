import type { AgentPubKeyB64, DnaHash, EntryHash } from '@holochain/client';
import { get, writable, type Readable } from '@holochain-open-dev/stores';
import type { ToolCompatibilityId } from '@theweave/moss-types';
import {
  advertExpiry,
  sortPlayers,
  stillOnline,
  type LobbyAdvert,
  type OnlinePlayer,
} from './lobby-view.js';
import {
  cleanNickname,
  MAX_STATUS_GAMES,
  parseLobbyMessage,
  type LobbyMessage,
  type PartyInvite,
} from './messages.js';

const REPORT_EVERY_MS = 20_000;
const REFRESH_ADVERTS_EVERY_MS = 8_000;
/** A report goes to at most this many players, so that a full lobby stays usable. */
const MAX_REPORTED_TO = 200;
/** More open requests than this are more than a person can answer. */
const MAX_REQUESTS = 20;

export type LobbySettings = {
  /** Whether to be in the lobby whenever Game Hub runs. */
  on: boolean;
  nickname: string;
  /** The games I would play. */
  games: ToolCompatibilityId[];
  blocked: AgentPubKeyB64[];
};

export const DEFAULT_LOBBY_SETTINGS: LobbySettings = {
  on: false,
  nickname: '',
  games: [],
  blocked: [],
};

export type NewAdvert = {
  game: ToolCompatibilityId;
  note: string;
  players: number;
  startsAt: number | undefined;
};

/** The lobby network, seen from one player. */
export interface LobbyConnection {
  myKey: AgentPubKeyB64;
  postAdvert(advert: NewAdvert & { nickname: string; expiresAt: number }): Promise<void>;
  withdrawAdvert(hash: string): Promise<void>;
  adverts(): Promise<LobbyAdvert[]>;
  /** Lists me as somebody who is here at this time. */
  arrive(): Promise<void>;
  recentAgents(): Promise<AgentPubKeyB64[]>;
  send(content: string, to: AgentPubKeyB64[]): Promise<void>;
}

export type ReadyParty = { groupDnaHash: DnaHash; appletHash: EntryHash | undefined };

export interface LobbyDeps {
  connect(onMessage: (from: AgentPubKeyB64, content: string) => void): Promise<LobbyConnection>;
  disconnect(): Promise<void>;
  /** Makes a new party that has the game. */
  hostParty(
    advert: LobbyAdvert,
    nickname: string,
  ): Promise<{ party: ReadyParty; invite: PartyInvite }>;
  /** Joins a party and installs the game that the advert promised. */
  joinParty(invite: PartyInvite, advert: LobbyAdvert, nickname: string): Promise<ReadyParty>;
  openParty(party: ReadyParty): void;
  /** The game on screen, if there is one. */
  playing(): ToolCompatibilityId | undefined;
  loadSettings(): LobbySettings;
  saveSettings(settings: LobbySettings): void;
  onRequest(request: JoinRequest, advert: LobbyAdvert): void;
  onNewAdvert(advert: LobbyAdvert): void;
}

export type JoinRequest = { advert: string; from: AgentPubKeyB64; nickname: string };

/** How my request to play goes. */
export type RequestStatus = 'waiting' | 'declined' | 'joining' | 'joined' | 'failed';

export type LobbyState = {
  status: 'off' | 'connecting' | 'on' | 'failed';
  settings: LobbySettings;
  myKey: AgentPubKeyB64 | undefined;
  online: OnlinePlayer[];
  adverts: LobbyAdvert[];
  /** Players who ask to join a game that I advertise. */
  requests: JoinRequest[];
  /** My own requests, by advert. */
  asked: Record<string, RequestStatus>;
  /** The advert for which a party is being set up. */
  settingUp: string | undefined;
};

type Hosted = { party: ReadyParty; invite: PartyInvite };

/** Where players of all games find each other. See `messages.ts` for what they tell each other. */
export class LobbyStore {
  private readonly _state = writable<LobbyState>({
    status: 'off',
    settings: DEFAULT_LOBBY_SETTINGS,
    myKey: undefined,
    online: [],
    adverts: [],
    requests: [],
    asked: {},
    settingUp: undefined,
  });
  readonly state: Readable<LobbyState> = this._state;

  private connection: LobbyConnection | undefined;
  private timers: ReturnType<typeof setInterval>[] = [];
  /** The party of each advert, so that all who are accepted meet in one. */
  private readonly hosted = new Map<string, Promise<Hosted>>();
  /** My answer to each player, by advert, to repeat it when they did not hear it. */
  private readonly answers = new Map<string, Map<AgentPubKeyB64, 'accept' | 'decline'>>();
  private knownAdverts: Set<string> | undefined;

  constructor(private readonly deps: LobbyDeps) {
    this.patch({ settings: deps.loadSettings() });
  }

  private get now(): LobbyState {
    return get(this._state);
  }

  private patch(change: Partial<LobbyState>) {
    this._state.update((state) => ({ ...state, ...change }));
  }

  private saveSettings(change: Partial<LobbySettings>) {
    const settings = { ...this.now.settings, ...change };
    this.deps.saveSettings(settings);
    this.patch({ settings });
  }

  /** Goes back into the lobby if I was in it when Game Hub closed. */
  async resume() {
    if (this.now.settings.on && this.now.status === 'off') await this.goOnline();
  }

  async goOnline(nickname = this.now.settings.nickname) {
    const name = cleanNickname(nickname);
    if (!name) throw new Error('A nickname is needed.');
    if (this.now.status === 'on' || this.now.status === 'connecting') return;
    this.saveSettings({ on: true, nickname: name });
    this.patch({ status: 'connecting' });
    try {
      const connection = await this.deps.connect((from, content) => this.receive(from, content));
      if (!this.now.settings.on) {
        await this.deps.disconnect();
        return;
      }
      this.connection = connection;
      this.patch({ status: 'on', myKey: this.connection.myKey });
    } catch (e) {
      this.patch({ status: 'failed' });
      throw e;
    }
    const repeat = (task: () => Promise<void>, ms: number) => {
      const run = () => task().catch((e) => console.warn('[lobby]', e));
      void run();
      this.timers.push(setInterval(run, ms));
    };
    repeat(() => this.report(), REPORT_EVERY_MS);
    repeat(() => this.refreshAdverts(), REFRESH_ADVERTS_EVERY_MS);
  }

  async goOffline() {
    this.saveSettings({ on: false });
    this.timers.forEach(clearInterval);
    this.timers = [];
    const connection = this.connection;
    this.connection = undefined;
    const { adverts, myKey, online } = this.now;
    this.patch({ status: 'off', online: [], adverts: [], requests: [], asked: {} });
    this.knownAdverts = undefined;
    if (!connection) return;
    // Nobody can answer requests for the adverts of a player who left.
    for (const advert of adverts.filter((a) => a.author === myKey)) {
      await connection
        .withdrawAdvert(advert.hash)
        .catch((e) => console.warn('[lobby] An advert could not be withdrawn', e));
    }
    await connection
      .send(
        JSON.stringify({ type: 'bye' } satisfies LobbyMessage),
        online.map((p) => p.agent),
      )
      .catch(() => {});
    await this.deps.disconnect();
  }

  /** Whether I would play this game. */
  async setInterest(game: ToolCompatibilityId, interested: boolean) {
    const others = this.now.settings.games.filter((g) => g !== game);
    this.saveSettings({ games: interested ? [game, ...others] : others });
    await this.report();
  }

  block(agent: AgentPubKeyB64) {
    const { settings, online, requests } = this.now;
    this.saveSettings({ blocked: [...new Set([...settings.blocked, agent])] });
    this.patch({
      online: online.filter((p) => p.agent !== agent),
      requests: requests.filter((r) => r.from !== agent),
    });
  }

  unblockAll() {
    this.saveSettings({ blocked: [] });
  }

  async advertise(advert: NewAdvert) {
    const expiresAt = advertExpiry(advert.startsAt, Date.now());
    await this.connected().postAdvert({
      ...advert,
      nickname: this.now.settings.nickname,
      expiresAt,
    });
    if (!this.now.settings.games.includes(advert.game)) await this.setInterest(advert.game, true);
    await this.refreshAdverts();
  }

  async withdraw(hash: string) {
    await this.connected().withdrawAdvert(hash);
    this.patch({
      adverts: this.now.adverts.filter((a) => a.hash !== hash),
      requests: this.now.requests.filter((r) => r.advert !== hash),
    });
  }

  /** Asks the author of an advert to play. */
  async ask(advert: LobbyAdvert) {
    this.setAsked(advert.hash, 'waiting');
    await this.sendRequest(advert);
  }

  /** Lets a player in. The first one makes the party, and the others join the same one. */
  async accept(request: JoinRequest) {
    const advert = this.now.adverts.find((a) => a.hash === request.advert);
    if (!advert) return;
    this.answer(request, 'accept');
    const first = !this.hosted.has(advert.hash);
    if (first) {
      this.patch({ settingUp: advert.hash });
      this.hosted.set(advert.hash, this.deps.hostParty(advert, this.now.settings.nickname));
    }
    try {
      const { party, invite } = await this.hosted.get(advert.hash)!;
      await this.send({ type: 'accept', advert: advert.hash, invite }, [request.from]);
      if (first) this.deps.openParty(party);
      const accepted = [...(this.answers.get(advert.hash)?.values() ?? [])].filter(
        (a) => a === 'accept',
      );
      if (accepted.length >= advert.players) {
        const late = this.now.requests.filter((r) => r.advert === advert.hash);
        await Promise.all(late.map((r) => this.decline(r)));
        await this.withdraw(advert.hash);
      }
    } catch (e) {
      // The player keeps asking while they wait, so the request comes back by itself.
      this.answers.get(advert.hash)?.delete(request.from);
      if (first) this.hosted.delete(advert.hash);
      throw e;
    } finally {
      if (first) this.patch({ settingUp: undefined });
    }
  }

  async decline(request: JoinRequest) {
    this.answer(request, 'decline');
    await this.send({ type: 'decline', advert: request.advert }, [request.from]);
  }

  private connected(): LobbyConnection {
    if (!this.connection) throw new Error('Not in the lobby.');
    return this.connection;
  }

  private send(message: LobbyMessage, to: AgentPubKeyB64[]): Promise<void> {
    return to.length > 0 ? this.connected().send(JSON.stringify(message), to) : Promise.resolve();
  }

  private sendRequest(advert: LobbyAdvert) {
    return this.send(
      { type: 'request', advert: advert.hash, nickname: this.now.settings.nickname },
      [advert.author],
    );
  }

  private setAsked(advert: string, status: RequestStatus) {
    this.patch({ asked: { ...this.now.asked, [advert]: status } });
  }

  private answer(request: JoinRequest, answer: 'accept' | 'decline') {
    const answers = this.answers.get(request.advert) ?? new Map();
    this.answers.set(request.advert, answers.set(request.from, answer));
    this.patch({
      requests: this.now.requests.filter(
        (r) => r.advert !== request.advert || r.from !== request.from,
      ),
    });
  }

  private status(ask: boolean): LobbyMessage {
    const { nickname, games } = this.now.settings;
    return {
      type: 'status',
      nickname,
      games: games.slice(0, MAX_STATUS_GAMES),
      playing: this.deps.playing(),
      ask,
    };
  }

  /** Tells the others that I am here, and forgets those who no longer tell me. */
  async report() {
    const connection = this.connection;
    if (!connection) return;
    this.patch({ online: stillOnline(this.now.online, Date.now()) });
    await connection.arrive();
    const { online, settings, adverts, asked } = this.now;
    const recent = await connection.recentAgents();
    const others = [...new Set([...online.map((p) => p.agent), ...recent])].filter(
      (agent) => agent !== connection.myKey && !settings.blocked.includes(agent),
    );
    await this.send(this.status(true), others.slice(0, MAX_REPORTED_TO));
    // A message can get lost, so an unanswered request is repeated.
    const waiting = adverts.filter((a) => asked[a.hash] === 'waiting');
    await Promise.all(waiting.map((advert) => this.sendRequest(advert)));
  }

  async refreshAdverts() {
    const connection = this.connection;
    if (!connection) return;
    const adverts = await connection.adverts();
    if (this.connection !== connection) return;
    const known = this.knownAdverts;
    this.knownAdverts = new Set(adverts.map((a) => a.hash));
    this.patch({ adverts });
    const { games, blocked } = this.now.settings;
    if (!known) return;
    for (const advert of adverts) {
      const mine = advert.author === connection.myKey;
      if (known.has(advert.hash) || mine || blocked.includes(advert.author)) continue;
      if (games.includes(advert.game)) this.deps.onNewAdvert(advert);
    }
  }

  private receive(from: AgentPubKeyB64, content: string) {
    if (!this.connection || from === this.connection.myKey) return;
    if (this.now.settings.blocked.includes(from)) return;
    const message = parseLobbyMessage(content);
    if (!message) return;
    this.handle(from, message).catch((e) => console.warn('[lobby] A message failed', e));
  }

  private async handle(from: AgentPubKeyB64, message: LobbyMessage) {
    switch (message.type) {
      case 'status': {
        const { nickname, games, playing } = message;
        const player = { agent: from, nickname, games, playing, lastSeen: Date.now() };
        const others = this.now.online.filter((p) => p.agent !== from);
        const isNew = others.length === this.now.online.length;
        this.patch({ online: sortPlayers([...others, player]) });
        // Whoever I do not know yet may not know me either.
        if (message.ask && isNew) await this.send(this.status(false), [from]);
        return;
      }
      case 'bye':
        this.patch({ online: this.now.online.filter((p) => p.agent !== from) });
        return;
      case 'request':
        return this.receiveRequest({ advert: message.advert, from, nickname: message.nickname });
      case 'accept':
        return this.receiveAccept(from, message.advert, message.invite);
      case 'decline': {
        const advert = this.now.adverts.find((a) => a.hash === message.advert);
        if (advert?.author === from && this.now.asked[advert.hash] === 'waiting') {
          this.setAsked(advert.hash, 'declined');
        }
      }
    }
  }

  private async receiveRequest(request: JoinRequest) {
    const given = this.answers.get(request.advert)?.get(request.from);
    if (given === 'accept') {
      const hosted = await this.hosted.get(request.advert);
      if (hosted) {
        const { invite } = hosted;
        await this.send({ type: 'accept', advert: request.advert, invite }, [request.from]);
      }
      return;
    }
    const advert = this.now.adverts.find((a) => a.hash === request.advert);
    if (given === 'decline' || !advert) {
      await this.send({ type: 'decline', advert: request.advert }, [request.from]);
      return;
    }
    const { requests, myKey } = this.now;
    if (advert.author !== myKey || requests.length >= MAX_REQUESTS) return;
    if (requests.some((r) => r.advert === request.advert && r.from === request.from)) return;
    this.patch({ requests: [...requests, request] });
    this.deps.onRequest(request, advert);
  }

  /** Only the author of an advert that I asked for can bring me into a party. */
  private async receiveAccept(from: AgentPubKeyB64, hash: string, invite: PartyInvite) {
    const advert = this.now.adverts.find((a) => a.hash === hash);
    if (advert?.author !== from || this.now.asked[hash] !== 'waiting') return;
    this.setAsked(hash, 'joining');
    try {
      const party = await this.deps.joinParty(invite, advert, this.now.settings.nickname);
      this.setAsked(hash, 'joined');
      this.deps.openParty(party);
    } catch (e) {
      this.setAsked(hash, 'failed');
      throw e;
    }
  }
}
