import type { AgentPubKeyB64, DnaHash, EntryHash } from '@holochain/client';
import { get, writable, type Readable } from '@holochain-open-dev/stores';
import type { ToolCompatibilityId } from '@theweave/moss-types';
import { parseFriendCode } from './friend-code.js';
import { Friends, NO_FRIENDS, type FriendRequest, type SavedFriends } from './friends.js';
import {
  advertExpiry,
  sortPlayers,
  stillOnline,
  type LobbyAdvert,
  type OnlinePlayer,
} from './lobby-view.js';
import {
  cleanNickname,
  cleanStatusText,
  MAX_STATUS_GAMES,
  parseLobbyMessage,
  parsePartyFriendAsk,
  type LobbyMessage,
  type PartyFriendAsk,
  type PartyInvite,
} from './messages.js';

const REPORT_EVERY_MS = 20_000;
const REFRESH_ADVERTS_EVERY_MS = 8_000;
/** A report goes to at most this many players, so that a full lobby stays usable. */
const MAX_REPORTED_TO = 200;
/** More open requests than this are more than a person can answer. */
const MAX_REQUESTS = 20;
/** After this long, an invitation says little about whether I am still waiting. */
const INVITE_FOR_MS = 10 * 60_000;

/**
 * `hidden`: I am in the lobby and see others, but tell nobody that I am here. What I
 * do towards somebody, such as an advert or an invitation, still reaches them.
 */
export type Visibility = 'online' | 'away' | 'hidden';

export type LobbySettings = {
  /** Whether to be in the lobby whenever Game Hub runs. */
  on: boolean;
  nickname: string;
  visibility: Visibility;
  /** What I say about myself to the others in the lobby. */
  statusText: string;
  /** The games I would play. */
  games: ToolCompatibilityId[];
  blocked: AgentPubKeyB64[];
  /** The names under which I knew the blocked players. */
  blockedNames: Record<AgentPubKeyB64, string>;
} & SavedFriends;

export const DEFAULT_LOBBY_SETTINGS: LobbySettings = {
  on: false,
  nickname: '',
  visibility: 'online',
  statusText: '',
  games: [],
  blocked: [],
  blockedNames: {},
  ...NO_FRIENDS,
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
  /** Sends a friend request within a party. */
  sendInParty(group: DnaHash, to: AgentPubKeyB64, content: string): Promise<void>;
  /** Whether my store has the game. */
  hasGame(game: ToolCompatibilityId): boolean;
  /** The game on screen, if there is one. */
  playing(): ToolCompatibilityId | undefined;
  loadSettings(): LobbySettings;
  saveSettings(settings: LobbySettings): void;
  onRequest(request: JoinRequest, advert: LobbyAdvert): void;
  onNewAdvert(advert: LobbyAdvert): void;
  onFriendRequest(request: FriendRequest): void;
  onInvite(invite: LobbyAdvert): void;
  onInviteDeclined(nickname: string): void;
  /** Reports to moderators also travel in the lobby. Returns whether the message was one. */
  receiveReport(from: AgentPubKeyB64, content: string): boolean;
  /** What Play now sends also travels in the lobby. Returns whether the message was one. */
  receiveQuickMatch(from: AgentPubKeyB64, content: string): boolean;
  /** So does what the list of open matches sends. Returns whether the message was one. */
  receiveOpenMatches(from: AgentPubKeyB64, content: string): boolean;
  /** And invitations to clans. Returns whether the message was one. */
  receiveClans(from: AgentPubKeyB64, content: string): boolean;
  /** And which signed results are whose. Returns whether the message was one. */
  receiveCareers(from: AgentPubKeyB64, content: string): boolean;
  /** The other members of my clan. */
  clanMates(): AgentPubKeyB64[];
  /** The tag of my clan, if I show it to everybody. */
  clanTag(): string | undefined;
  /** Called regularly while I am in the lobby, for reports that did not arrive yet. */
  sendReports(): void;
}

export type JoinRequest = { advert: string; from: AgentPubKeyB64; nickname: string };

/** How my request to play goes. */
export type RequestStatus = 'waiting' | 'declined' | 'joining' | 'joined' | 'failed';

/** What became of a friend code that I entered. */
export type AddedByCode =
  | { result: 'invalid' | 'mine' }
  | { result: 'known' | 'asked' | 'friends'; nickname: string };

/** A friend whom I invited, and what they said. */
export type SentInvite = {
  advert: LobbyAdvert;
  to: AgentPubKeyB64;
  status: 'waiting' | 'accepted' | 'declined';
};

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
  /** Players who want to be my friend. */
  friendRequests: FriendRequest[];
  /** Friends' invitations to me. Each is an advert that only I got. */
  invites: LobbyAdvert[];
  sentInvites: SentInvite[];
};

/** An advert of the lobby or an invitation, mine or of somebody else. */
export function findAdvert(state: LobbyState, hash: string): LobbyAdvert | undefined {
  return [...state.adverts, ...state.invites, ...state.sentInvites.map((i) => i.advert)].find(
    (a) => a.hash === hash,
  );
}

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
    friendRequests: [],
    invites: [],
    sentInvites: [],
  });
  readonly state: Readable<LobbyState> = this._state;

  private connection: LobbyConnection | undefined;
  private timers: ReturnType<typeof setInterval>[] = [];
  /** The party of each advert, so that all who are accepted meet in one. */
  private readonly hosted = new Map<string, Promise<Hosted>>();
  /** My answer to each player, by advert, to repeat it when they did not hear it. */
  private readonly answers = new Map<string, Map<AgentPubKeyB64, 'accept' | 'decline'>>();
  private knownAdverts: Set<string> | undefined;

  private readonly friends = new Friends({
    saved: () => this.now.settings,
    save: (change) => this.saveSettings(change),
    requests: () => this.now.friendRequests,
    setRequests: (friendRequests) => this.patch({ friendRequests }),
    nickname: () => this.shownNickname(),
    send: async (message, to) => {
      if (this.connection) await this.send(message, [to]);
    },
    onRequest: (request) => this.deps.onFriendRequest(request),
  });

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

  /** How others see me: under my nickname, behind the tag of my clan if I show it. */
  shownNickname(): string {
    const { nickname } = this.now.settings;
    const tag = this.deps.clanTag();
    return tag ? cleanNickname(`[${tag}] ${nickname}`)! : nickname;
  }

  isFriend(agent: AgentPubKeyB64): boolean {
    return this.friends.isFriend(agent);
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
    this.patch({ invites: [], sentInvites: [] });
    this.knownAdverts = undefined;
    if (!connection) return;
    const mine = adverts.filter((a) => a.author === myKey);
    if (this.now.settings.visibility === 'hidden') await this.withdrawAll(connection, mine);
    else await this.leaveSight(connection, mine, online);
    await this.deps.disconnect();
  }

  async setVisibility(visibility: Visibility) {
    const wasHidden = this.now.settings.visibility === 'hidden';
    this.saveSettings({ visibility });
    const { connection } = this;
    if (visibility === 'hidden' && connection && !wasHidden) {
      const { adverts, myKey, online } = this.now;
      const mine = adverts.filter((a) => a.author === myKey);
      this.patch({ adverts: adverts.filter((a) => a.author !== myKey) });
      await this.leaveSight(connection, mine, online);
    }
    await this.report();
  }

  /** Takes me off the pages of the others. */
  private async leaveSight(
    connection: LobbyConnection,
    adverts: LobbyAdvert[],
    online: OnlinePlayer[],
  ) {
    const bye = JSON.stringify({ type: 'bye' } satisfies LobbyMessage);
    const others = online.map((p) => p.agent);
    await connection.send(bye, others).catch(() => {});
    await this.withdrawAll(connection, adverts);
  }

  /** Nobody can answer requests for the adverts of a player who is not there. */
  private async withdrawAll(connection: LobbyConnection, adverts: LobbyAdvert[]) {
    for (const advert of adverts) {
      await connection
        .withdrawAdvert(advert.hash)
        .catch((e) => console.warn('[lobby] An advert could not be withdrawn', e));
    }
  }

  /** Whether I would play this game. */
  async setInterest(game: ToolCompatibilityId, interested: boolean) {
    const others = this.now.settings.games.filter((g) => g !== game);
    this.saveSettings({ games: interested ? [game, ...others] : others });
    await this.report();
  }

  async setStatusText(text: string) {
    this.saveSettings({ statusText: cleanStatusText(text) });
    await this.report();
  }

  block(agent: AgentPubKeyB64, nickname: string) {
    void this.leaveSightOf(agent).catch((e) => console.warn('[lobby]', e));
    const { settings, online, requests, invites, sentInvites } = this.now;
    this.saveSettings({
      blocked: [...new Set([...settings.blocked, agent])],
      blockedNames: { ...settings.blockedNames, [agent]: nickname },
    });
    this.patch({
      online: online.filter((p) => p.agent !== agent),
      requests: requests.filter((r) => r.from !== agent),
      invites: invites.filter((i) => i.author !== agent),
      sentInvites: sentInvites.filter((i) => i.to !== agent),
    });
  }

  /** To a blocked player it looks as if I went offline. */
  private async leaveSightOf(agent: AgentPubKeyB64) {
    await this.friends.remove(agent);
    if (this.connection && this.visible) await this.send({ type: 'bye' }, [agent]);
  }

  unblock(agent: AgentPubKeyB64) {
    const { blocked, blockedNames } = this.now.settings;
    const { [agent]: _, ...names } = blockedNames;
    this.saveSettings({ blocked: blocked.filter((b) => b !== agent), blockedNames: names });
  }

  /** Asks a player to be friends, or agrees if they asked me. */
  addFriend(agent: AgentPubKeyB64, nickname: string): Promise<void> {
    return this.friends.add(agent, nickname);
  }

  /**
   * Asks the player whose friend code this is, or agrees if they asked me. They get
   * the request as soon as both of us are in the lobby.
   */
  async addFriendByCode(text: string): Promise<AddedByCode> {
    const code = parseFriendCode(text);
    if (!code) return { result: 'invalid' };
    const { agent, nickname } = code;
    if (agent === this.connected().myKey) return { result: 'mine' };
    if (this.friends.find(agent)) return { result: 'known', nickname };
    // Whoever enters the code of a player whom they blocked changed their mind.
    this.unblock(agent);
    await this.friends.add(agent, nickname);
    return { result: this.friends.isFriend(agent) ? 'friends' : 'asked', nickname };
  }

  acceptFriend(request: FriendRequest): Promise<void> {
    return this.friends.accept(request);
  }

  declineFriend(request: FriendRequest): Promise<void> {
    return this.friends.decline(request);
  }

  async removeFriend(agent: AgentPubKeyB64) {
    const { invites, sentInvites } = this.now;
    this.patch({
      invites: invites.filter((i) => i.author !== agent),
      sentInvites: sentInvites.filter((i) => i.to !== agent),
    });
    await this.friends.remove(agent);
  }

  /**
   * Asks a party member to be friends. My key in the lobby differs from the one in
   * parties, so this tells it to that member, and to nobody else.
   */
  async askPartyMember(group: DnaHash, member: AgentPubKeyB64) {
    const ask: PartyFriendAsk = {
      lobbyKey: this.connected().myKey,
      nickname: this.shownNickname(),
      code: this.friends.codeFor(member),
    };
    await this.deps.sendInParty(group, member, JSON.stringify(ask));
  }

  receiveInParty(from: AgentPubKeyB64, content: string) {
    const ask = parsePartyFriendAsk(content);
    if (!ask || this.now.settings.blocked.includes(ask.lobbyKey)) return;
    if (ask.lobbyKey === this.now.myKey) return;
    this.friends
      .receiveInParty(from, ask)
      .catch((e) => console.warn('[lobby] A friend request failed', e));
  }

  /** Invites a friend to a game. Once they accept, both of us get a new party with it. */
  async invite(friend: AgentPubKeyB64, game: ToolCompatibilityId) {
    const now = Date.now();
    const advert: LobbyAdvert = {
      hash: crypto.randomUUID(),
      author: this.connected().myKey,
      nickname: this.shownNickname(),
      game,
      note: '',
      players: 1,
      postedAt: now,
      startsAt: undefined,
      expiresAt: now + INVITE_FOR_MS,
    };
    const others = this.now.sentInvites.filter((i) => i.to !== friend);
    this.patch({ sentInvites: [...others, { advert, to: friend, status: 'waiting' }] });
    await this.sendInvite(advert, friend);
  }

  async declineInvite(invite: LobbyAdvert) {
    this.setAsked(invite.hash, 'declined');
    this.dropInvite(invite.hash);
    await this.send({ type: 'decline', advert: invite.hash }, [invite.author]);
  }

  private sendInvite({ hash, game }: LobbyAdvert, friend: AgentPubKeyB64) {
    return this.send({ type: 'invite', advert: hash, game }, [friend]);
  }

  private dropInvite(hash: string) {
    this.patch({ invites: this.now.invites.filter((i) => i.hash !== hash) });
  }

  private setSentInvite(hash: string, status: SentInvite['status']) {
    this.patch({
      sentInvites: this.now.sentInvites.map((i) => (i.advert.hash === hash ? { ...i, status } : i)),
    });
  }

  private dropOldInvites() {
    const { asked, invites, sentInvites } = this.now;
    const open = (invite: LobbyAdvert) => invite.expiresAt > Date.now();
    this.patch({
      invites: invites.filter((i) => open(i) || asked[i.hash] === 'joining'),
      sentInvites: sentInvites.filter((i) => open(i.advert)),
    });
  }

  async advertise(advert: NewAdvert) {
    const expiresAt = advertExpiry(advert.startsAt, Date.now());
    await this.connected().postAdvert({
      ...advert,
      nickname: this.shownNickname(),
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
    const advert = findAdvert(this.now, request.advert);
    if (!advert) return;
    this.answer(request, 'accept');
    const first = !this.hosted.has(advert.hash);
    if (first) {
      this.patch({ settingUp: advert.hash });
      this.hosted.set(advert.hash, this.deps.hostParty(advert, this.shownNickname()));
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
        // An invitation is not in the network, so there is nothing to withdraw.
        const isInvite = this.now.sentInvites.some((i) => i.advert.hash === advert.hash);
        if (!isInvite) await this.withdraw(advert.hash);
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

  /** Sends something that is not part of finding players. */
  sendContent(content: string, to: AgentPubKeyB64[]): Promise<void> {
    return this.connected().send(content, to);
  }

  private send(message: LobbyMessage, to: AgentPubKeyB64[]): Promise<void> {
    return to.length > 0 ? this.connected().send(JSON.stringify(message), to) : Promise.resolve();
  }

  private sendRequest(advert: LobbyAdvert) {
    return this.send({ type: 'request', advert: advert.hash, nickname: this.shownNickname() }, [
      advert.author,
    ]);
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
    const { games, statusText, visibility } = this.now.settings;
    return {
      type: 'status',
      nickname: this.shownNickname(),
      games: games.slice(0, MAX_STATUS_GAMES),
      away: visibility === 'away',
      text: statusText,
      playing: this.deps.playing(),
      ask,
    };
  }

  private get visible(): boolean {
    return this.now.settings.visibility !== 'hidden';
  }

  private async showMyself(connection: LobbyConnection) {
    await connection.arrive();
    const others = await this.audience();
    // I may have left or hidden myself in the meantime.
    if (!this.visible || this.connection !== connection) return;
    await this.send(this.status(true), others);
  }

  /** Whoever may be in the lobby now, as far as I know, without players whom I blocked. */
  async audience(): Promise<AgentPubKeyB64[]> {
    const { connection } = this;
    if (!connection) return [];
    const recent = await connection.recentAgents();
    const { online, settings } = this.now;
    // Friends and clan members first, so that they see me however full the lobby is, and even if the
    // network has not told either of us yet that the other is here.
    const known = [...settings.friends.map((f) => f.agent), ...this.deps.clanMates()];
    return [...new Set([...known, ...online.map((p) => p.agent), ...recent])]
      .filter((agent) => agent !== connection.myKey && !settings.blocked.includes(agent))
      .slice(0, MAX_REPORTED_TO);
  }

  /** Tells the others that I am here unless I hide, and forgets those who no longer tell me. */
  async report() {
    const connection = this.connection;
    if (!connection) return;
    this.patch({ online: stillOnline(this.now.online, Date.now()) });
    if (this.visible) await this.showMyself(connection);
    const { adverts, asked } = this.now;
    // A message can get lost, so an unanswered request is repeated.
    this.dropOldInvites();
    this.deps.sendReports();
    const waiting = [...adverts, ...this.now.invites].filter((a) => asked[a.hash] === 'waiting');
    const unanswered = this.now.sentInvites.filter((i) => i.status === 'waiting');
    await Promise.all([
      ...waiting.map((advert) => this.sendRequest(advert)),
      ...unanswered.map(({ advert, to }) => this.sendInvite(advert, to)),
      this.visible && this.friends.repeat(this.now.online.map((p) => p.agent)),
    ]);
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
    if (this.deps.receiveReport(from, content)) return;
    if (this.now.settings.blocked.includes(from)) return;
    if (this.deps.receiveQuickMatch(from, content)) return;
    if (this.deps.receiveOpenMatches(from, content)) return;
    if (this.deps.receiveClans(from, content)) return;
    if (this.deps.receiveCareers(from, content)) return;
    const message = parseLobbyMessage(content);
    if (!message) return;
    this.handle(from, message).catch((e) => console.warn('[lobby] A message failed', e));
  }

  private async handle(from: AgentPubKeyB64, message: LobbyMessage) {
    switch (message.type) {
      case 'status': {
        const { nickname, games, away, text, playing } = message;
        const player = { agent: from, nickname, games, away, text, playing, lastSeen: Date.now() };
        const others = this.now.online.filter((p) => p.agent !== from);
        const isNew = others.length === this.now.online.length;
        this.patch({ online: sortPlayers([...others, player]) });
        this.friends.rename(from, nickname);
        if (!isNew || !this.visible) return;
        // Whoever I do not know yet may not know me either.
        if (message.ask) await this.send(this.status(false), [from]);
        await this.friends.appeared(from);
        return;
      }
      case 'bye':
        this.patch({ online: this.now.online.filter((p) => p.agent !== from) });
        return;
      case 'request':
        return this.receiveRequest({ advert: message.advert, from, nickname: message.nickname });
      case 'accept':
        return this.receiveAccept(from, message.advert, message.invite);
      case 'decline':
        return this.receiveDecline(from, message.advert);
      case 'invite':
        return this.receiveInvite(from, message.advert, message.game);
      case 'friend':
      case 'unfriend':
        return this.friends.receive(from, message);
    }
  }

  private receiveDecline(from: AgentPubKeyB64, hash: string) {
    const sent = this.now.sentInvites.find((i) => i.advert.hash === hash);
    if (sent) {
      if (sent.to !== from || sent.status !== 'waiting') return;
      this.setSentInvite(hash, 'declined');
      this.deps.onInviteDeclined(this.friends.find(from)?.nickname ?? '');
      return;
    }
    const advert = findAdvert(this.now, hash);
    if (advert?.author === from && this.now.asked[hash] === 'waiting') {
      this.setAsked(hash, 'declined');
      this.dropInvite(hash);
    }
  }

  /** Only a friend can invite me, and nothing happens until I agree. */
  private async receiveInvite(from: AgentPubKeyB64, hash: string, game: ToolCompatibilityId) {
    const friend = this.friends.find(from);
    if (friend?.state !== 'friends') return;
    if (this.now.asked[hash] === 'declined' || !this.deps.hasGame(game)) {
      await this.send({ type: 'decline', advert: hash }, [from]);
      return;
    }
    if (this.now.asked[hash] || findAdvert(this.now, hash)) return;
    const now = Date.now();
    const invite: LobbyAdvert = {
      hash,
      author: from,
      nickname: friend.nickname,
      game,
      note: '',
      players: 1,
      postedAt: now,
      startsAt: undefined,
      expiresAt: now + INVITE_FOR_MS,
    };
    // A new invitation takes the place of the one before, unless I already said yes to that.
    const others = this.now.invites.filter((i) => i.author !== from || this.now.asked[i.hash]);
    this.patch({ invites: [...others, invite] });
    this.deps.onInvite(invite);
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
    const sent = this.now.sentInvites.find((i) => i.advert.hash === request.advert);
    if (sent?.to === request.from) {
      this.setSentInvite(request.advert, 'accepted');
      return this.accept(request);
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
    const advert = findAdvert(this.now, hash);
    if (advert?.author !== from || this.now.asked[hash] !== 'waiting') return;
    this.setAsked(hash, 'joining');
    try {
      const party = await this.deps.joinParty(invite, advert, this.shownNickname());
      this.setAsked(hash, 'joined');
      this.dropInvite(hash);
      this.deps.openParty(party);
    } catch (e) {
      this.setAsked(hash, 'failed');
      throw e;
    }
  }
}
