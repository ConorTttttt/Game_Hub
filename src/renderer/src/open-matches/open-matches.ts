import type { AgentPubKeyB64 } from '@holochain/client';
import { get, writable, type Readable } from '@holochain-open-dev/stores';
import type { ToolCompatibilityId } from '@theweave/moss-types';
import type { ReadyParty } from '../lobby/lobby-store.js';
import type { PartyInvite } from '../lobby/messages.js';
import { MATCH_MODES, type MatchMode } from './modes.js';
import { HostedMatch, type HostedParty } from './hosted-match.js';
import {
  parseOpenMatchMessage,
  parseRoster,
  type OpenMatchMessage,
  type Refusal,
} from './open-match-messages.js';

const TICK_MS = 5_000;
/** Three lost messages. */
const LISTED_FOR_MS = 35_000;
const ANSWER_WITHIN_MS = 15_000;
/** How long a host can be silent before I give up on them. */
const SILENT_FOR_MS = 40_000;
const MAX_LISTED = 100;

/** My place in a party with the game, and my key in that game. */
export type JoinedParty = { party: ReadyParty; key: AgentPubKeyB64 };

export type ListedMatch = {
  id: string;
  host: AgentPubKeyB64;
  nickname: string;
  game: ToolCompatibilityId;
  mode: MatchMode;
  taken: number;
  most: number;
  approve: boolean;
  /** Whether both of us have the same version of the game. */
  sameVersion: boolean;
};

export type Guest = { agent: AgentPubKeyB64; nickname: string; ready: boolean };

export type HostingState = {
  id: string;
  game: ToolCompatibilityId;
  mode: MatchMode;
  approve: boolean;
  guests: Guest[];
  /** Players who wait for me to let them in. */
  asking: { agent: AgentPubKeyB64; nickname: string }[];
  /** Whether the match is on everybody's list. */
  listed: boolean;
  /** Whom I asked to come and who have no place yet. */
  invited: { agent: AgentPubKeyB64; nickname: string; declined: boolean }[];
  /** Whether enough players are ready, although there may be room for more. */
  canStart: boolean;
};

export type JoiningState = {
  match: ListedMatch;
  /** `waiting`: the host has to let me in. `seated`: I have a place. */
  status: 'asking' | 'waiting' | 'seated' | 'over';
  reason: Refusal | 'no-answer' | undefined;
  /** Everybody who has a place, as the host tells it. */
  names: string[];
};

/** The match that began, until I leave it. */
export type PlayingState = {
  id: string;
  game: ToolCompatibilityId;
  mode: MatchMode;
  party: ReadyParty;
  /** What every player got alike, to sign with the result. */
  roster: string;
  version: string;
  players: AgentPubKeyB64[];
  names: string[];
  /** My place in `players`. 0 is the host. */
  seat: number;
};

/** A 1v1 as the games know it that already start the matches of Play now. */
export function asQuickMatch(playing: PlayingState | undefined) {
  if (playing?.mode !== 'duel') return undefined;
  const { seat, players } = playing;
  return { round: 1, first: seat === 0, opponent: players[1 - seat] };
}

export type OpenMatchesState = {
  matches: ListedMatch[];
  /** Matches to which friends or clan members invite me. */
  invites: ListedMatch[];
  hosting: HostingState | undefined;
  joining: JoiningState | undefined;
  playing: PlayingState | undefined;
  /** My own match could not be set up. */
  hostingFailed: boolean;
};

export interface OpenMatchesDeps {
  myKey(): AgentPubKeyB64 | undefined;
  nickname(): string;
  blocked(): readonly AgentPubKeyB64[];
  /** Whether others may know that I am in the lobby although I do nothing there. */
  visible(): boolean;
  /** The players in the lobby as far as I know them, without blocked ones. */
  audience(): Promise<AgentPubKeyB64[]>;
  send(content: string, to: AgentPubKeyB64[]): Promise<void>;
  /** The version of the game that I would play, if it has this kind of match. */
  version(game: ToolCompatibilityId, mode: MatchMode): string | undefined;
  hostParty(game: ToolCompatibilityId, nickname: string): Promise<HostedParty>;
  joinParty(invite: PartyInvite, game: ToolCompatibilityId, nickname: string): Promise<JoinedParty>;
  openParty(party: ReadyParty): void;
  /** Removes a party that nobody needs any more. */
  leaveParty(party: ReadyParty): void;
  /** Somebody took a place in my match, or asks for one. */
  onGuest(guest: { nickname: string; asks: boolean }, game: ToolCompatibilityId): void;
  onStart(game: ToolCompatibilityId): void;
  /** Whether this player may invite me: a friend, or a member of my clan. */
  knows(agent: AgentPubKeyB64): boolean;
  onInvite(match: ListedMatch): void;
}

type Joining = JoiningState & { askedAt: number; heardAt: number; mine: JoinedParty | undefined };

const sameBytes = (a: Uint8Array | undefined, b: Uint8Array) =>
  a?.length === b.length && a.every((byte, i) => byte === b[i]);

/**
 * The public list of open matches, seen from one player: I host one or join one, and see
 * everybody else's. There is no server. A host repeats their match to the players in the
 * lobby while they are there, and it leaves the lists by itself when they are not.
 */
export class OpenMatches {
  private readonly _state = writable<OpenMatchesState>({
    matches: [],
    invites: [],
    hosting: undefined,
    joining: undefined,
    playing: undefined,
    hostingFailed: false,
  });
  readonly state: Readable<OpenMatchesState> = this._state;

  private readonly listed = new Map<
    AgentPubKeyB64,
    Extract<OpenMatchMessage, { type: 'match-open' }> & { seenAt: number }
  >();
  private hosted: HostedMatch | undefined;
  private joined: Joining | undefined;
  /** Matches that I hosted or joined. Nobody else learns from an answer that I am here. */
  private readonly past = new Set<string>();
  /** Matches whose invitation I have seen, and whether I turned it down. */
  private readonly invitations = new Map<string, 'open' | 'declined'>();
  /** The match whose party I am joining right now. */
  private entering: string | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;

  constructor(private readonly deps: OpenMatchesDeps) {}

  /** I am in the lobby. */
  async lobbyOpened() {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    // Hosts repeat their matches, so somebody who hides only sees them a little later.
    if (this.deps.visible()) await this.send({ type: 'match-list' }, await this.audience());
  }

  /** Without the lobby nobody can be heard. A match that began goes on in its party. */
  lobbyClosed() {
    clearInterval(this.timer);
    this.timer = undefined;
    this.listed.clear();
    this.hosted?.end();
    this.hosted = undefined;
    this.dropJoined();
    this.show();
  }

  /** I may have blocked somebody. */
  async lobbyChanged() {
    const blocked = this.deps.blocked();
    for (const agent of blocked) this.listed.delete(agent);
    if (this.joined && blocked.includes(this.joined.match.host)) await this.leave();
    for (const agent of blocked) this.hosted?.uninvite(agent);
    for (const agent of this.hosted?.players() ?? []) {
      if (blocked.includes(agent)) await this.hosted?.decline(agent);
    }
    this.show();
  }

  /** Opens a match to everybody in the lobby, or only to players whom I invite. */
  async host(game: ToolCompatibilityId, mode: MatchMode, approve: boolean, listed = true) {
    const version = this.deps.version(game, mode);
    if (!version) throw new Error('The store does not have this kind of match.');
    if (get(this._state).playing) throw new Error('Leave the match that you are in first.');
    await this.leave();
    this._state.update((state) => ({ ...state, hostingFailed: false }));
    const hosted = new HostedMatch(
      { game, mode, approve, listed, version },
      {
        ...this.deps,
        audience: () => this.audience(),
        send: (message, to) => this.send(message, to),
        onChange: () => this.show(),
        onStart: (playing) => this.begin(playing),
        onFailed: () => {
          if (this.hosted !== hosted) return;
          this.hosted = undefined;
          this._state.update((state) => ({ ...state, hostingFailed: true }));
          this.show();
        },
      },
    );
    this.hosted = hosted;
    this.past.add(hosted.id);
    this.show();
    await hosted.list();
  }

  /** Asks a friend or a member of my clan into my match. */
  async invite(agent: AgentPubKeyB64, nickname: string) {
    if (!this.deps.knows(agent)) throw new Error('Only friends and clan members can be invited.');
    await this.hosted?.askToCome(agent, nickname);
  }

  async declineInvite({ id, host }: ListedMatch) {
    this.invitations.set(id, 'declined');
    if (this.listed.get(host)?.id === id) this.listed.delete(host);
    this.show();
    await this.send({ type: 'match-leave', id }, [host]);
  }

  /** Lets in a player who asked. */
  accept(agent: AgentPubKeyB64): Promise<void> {
    return this.hosted?.accept(agent) ?? Promise.resolve();
  }

  /** Turns down a player who asked, or takes the place of one who has it. */
  decline(agent: AgentPubKeyB64): Promise<void> {
    return this.hosted?.decline(agent) ?? Promise.resolve();
  }

  /** Begins my match before it is full. A full one begins by itself. */
  start(): Promise<void> {
    return this.hosted?.start() ?? Promise.resolve();
  }

  async join(match: ListedMatch) {
    if (get(this._state).playing) throw new Error('Leave the match that you are in first.');
    await this.leave();
    const now = Date.now();
    this.joined = {
      match,
      status: 'asking',
      reason: undefined,
      names: [],
      askedAt: now,
      heardAt: now,
      mine: undefined,
    };
    this.past.add(match.id);
    this.show();
    await this.ask(this.joined);
  }

  /** Goes out of whatever I host, join or play. */
  async leave() {
    const { hosted, joined } = this;
    const { playing } = get(this._state);
    this.hosted = undefined;
    this.dropJoined();
    if (playing) {
      this._state.update((state) => ({ ...state, playing: undefined }));
      this.deps.leaveParty(playing.party);
    }
    this.show();
    await Promise.all([
      hosted?.stop(),
      joined && joined.status !== 'over' && !playing
        ? this.send({ type: 'match-leave', id: joined.match.id }, [joined.match.host])
        : undefined,
    ]);
  }

  /** The match that the game of this party has to play, if I arranged it here. */
  forGame(appletHash: Uint8Array): PlayingState | undefined {
    const { playing } = get(this._state);
    return playing && sameBytes(playing.party.appletHash, appletHash) ? playing : undefined;
  }

  /** Takes in a message of the lobby. Returns whether it was one about open matches. */
  receive(from: AgentPubKeyB64, content: string): boolean {
    const message = parseOpenMatchMessage(content);
    if (!message) return false;
    if (from !== this.deps.myKey() && !this.deps.blocked().includes(from)) {
      this.handle(from, message).catch((e) => console.warn('[open matches]', e));
    }
    return true;
  }

  private async handle(from: AgentPubKeyB64, message: OpenMatchMessage) {
    switch (message.type) {
      case 'match-list':
        return this.hosted?.list([from]);
      case 'match-open':
        // One for each player, under the key that Holochain says it came from.
        if (!this.listed.has(from) && this.listed.size >= MAX_LISTED) return;
        return this.receiveOpen(from, message);
      case 'match-gone':
        if (this.listed.get(from)?.id === message.id) this.listed.delete(from);
        this.show();
        return;
      case 'match-ask':
      case 'match-here':
        if (this.hosted?.id === message.id) return this.hosted.receive(from, message);
        if (this.past.has(message.id)) {
          await this.send({ type: 'match-no', id: message.id, reason: 'gone' }, [from]);
        }
        return;
      case 'match-leave':
      case 'match-got-start':
        if (this.hosted?.id === message.id) await this.hosted.receive(from, message);
        return;
    }
    const { joined } = this;
    if (joined?.match.id === message.id && joined.match.host === from) {
      if (joined.status !== 'over') await this.receiveFromHost(joined, message);
    } else if (message.type !== 'match-no' && this.past.has(message.id)) {
      // They keep a place that I no longer want. A refusal is never answered.
      await this.send({ type: 'match-leave', id: message.id }, [from]);
    }
  }

  private receiveOpen(
    from: AgentPubKeyB64,
    message: Extract<OpenMatchMessage, { type: 'match-open' }>,
  ) {
    const invited = message.invited && this.deps.knows(from);
    // One that was on its way when I said no.
    if (invited && this.invitations.get(message.id) === 'declined') return;
    this.listed.set(from, { ...message, invited, seenAt: Date.now() });
    if (invited && !this.invitations.has(message.id)) {
      this.invitations.set(message.id, 'open');
      const match = this.describe(from);
      if (match) this.deps.onInvite(match);
    }
    this.show();
  }

  private async receiveFromHost(
    joined: Joining,
    message: Extract<
      OpenMatchMessage,
      { type: 'match-wait' | 'match-no' | 'match-seat' | 'match-lobby' | 'match-start' }
    >,
  ) {
    joined.heardAt = Date.now();
    switch (message.type) {
      case 'match-wait':
        if (joined.status === 'asking') joined.status = 'waiting';
        // The party of the host takes a while, but the place is already mine.
        if (message.seated && joined.status === 'waiting') joined.status = 'seated';
        break;
      case 'match-no':
        if (!get(this._state).playing) this.over(joined, message.reason);
        return;
      case 'match-lobby':
        joined.names = message.names;
        break;
      case 'match-seat':
        joined.status = 'seated';
        this.show();
        return this.enter(joined, message.invite);
      case 'match-start':
        return this.receiveStart(joined, message);
    }
    this.show();
  }

  /** Joins the party of the host, once for each match. */
  private async enter(joined: Joining, invite: PartyInvite) {
    const { id, game } = joined.match;
    if (this.entering === id || joined.mine) return;
    this.entering = id;
    try {
      const mine = await this.deps.joinParty(invite, game, this.deps.nickname());
      if (this.joined !== joined || joined.status === 'over') {
        this.deps.leaveParty(mine.party);
        return;
      }
      joined.mine = mine;
      joined.heardAt = Date.now();
      await this.sayHere(joined);
    } catch (e) {
      console.error('[open matches] The party could not be joined', e);
      if (this.joined !== joined || joined.status === 'over') return;
      this.over(joined, 'failed');
      await this.send({ type: 'match-leave', id }, [joined.match.host]);
    } finally {
      if (this.entering === id) this.entering = undefined;
    }
  }

  /** Accepts only the kind of match that I chose, with me in it under my own key. */
  private async receiveStart(
    joined: Joining,
    { id, roster: text, names }: Extract<OpenMatchMessage, { type: 'match-start' }>,
  ) {
    const { mine, match } = joined;
    const roster = parseRoster(text);
    if (!mine || !roster || roster.mode !== match.mode) return;
    const seat = roster.players.indexOf(mine.key);
    if (seat < 1 || roster.version !== this.deps.version(match.game, match.mode)) return;
    await this.send({ type: 'match-got-start', id }, [match.host]);
    if (this.joined !== joined || get(this._state).playing) return;
    const { mode, version, players } = roster;
    const { party } = mine;
    this.begin({ id, game: match.game, mode, party, roster: text, version, players, names, seat });
  }

  private begin(playing: PlayingState) {
    this._state.update((state) => ({ ...state, playing }));
    this.show();
    this.deps.onStart(playing.game);
    this.deps.openParty(playing.party);
  }

  private over(joined: Joining, reason: JoiningState['reason']) {
    if (joined.mine) this.deps.leaveParty(joined.mine.party);
    this.joined = { ...joined, status: 'over', reason, mine: undefined };
    this.show();
  }

  private dropJoined() {
    const { joined } = this;
    this.joined = undefined;
    if (joined?.mine && !get(this._state).playing) this.deps.leaveParty(joined.mine.party);
  }

  private async tick() {
    const now = Date.now();
    for (const [host, { seenAt }] of this.listed) {
      if (now - seenAt > LISTED_FOR_MS) this.listed.delete(host);
    }
    const { joined } = this;
    if (joined && joined.status !== 'over' && !get(this._state).playing) {
      const patience = joined.status === 'asking' ? ANSWER_WITHIN_MS : SILENT_FOR_MS;
      if (now - joined.heardAt > patience) this.over(joined, 'no-answer');
      // Asking again also brings back an invitation that got lost.
      else if (joined.mine || this.entering === joined.match.id) await this.sayHere(joined);
      else await this.ask(joined);
    }
    await this.hosted?.tick();
    this.show();
  }

  private ask({ match }: Joining) {
    const version = this.deps.version(match.game, match.mode);
    if (!version) return Promise.resolve();
    const nickname = this.deps.nickname();
    return this.send({ type: 'match-ask', id: match.id, nickname, version }, [match.host]);
  }

  private sayHere({ match, mine }: Joining) {
    return this.send({ type: 'match-here', id: match.id, key: mine?.key }, [match.host]);
  }

  private audience(): Promise<AgentPubKeyB64[]> {
    return this.deps.audience().catch(() => []);
  }

  private send(message: OpenMatchMessage, to: AgentPubKeyB64[]): Promise<void> {
    if (to.length === 0) return Promise.resolve();
    // A lost message is repeated, or its absence noticed.
    return this.deps
      .send(JSON.stringify(message), to)
      .catch((e) => console.warn('[open matches] A message could not be sent', e));
  }

  /** Everybody else's matches of the games that I have, those that I can join first. */
  private matches(): ListedMatch[] {
    const usable = (m: ListedMatch) => m.sameVersion && m.taken < m.most;
    return [...this.listed.keys()]
      .flatMap((host) => this.describe(host) ?? [])
      .sort(
        (a, b) => Number(usable(b)) - Number(usable(a)) || a.nickname.localeCompare(b.nickname),
      );
  }

  private describe(host: AgentPubKeyB64): ListedMatch | undefined {
    const listed = this.listed.get(host);
    if (!listed) return undefined;
    const { id, game, mode, version, nickname, taken, invited } = listed;
    const mine = this.deps.version(game, mode);
    if (!mine) return undefined;
    const { most } = MATCH_MODES[mode];
    const sameVersion = version === mine;
    // The host lets those in at once whom they invited.
    const approve = listed.approve && !invited;
    return { id, host, nickname, game, mode, taken, most, approve, sameVersion };
  }

  /** What friends and clan members ask me to join, unless I am in it already. */
  private invites(): ListedMatch[] {
    const { joined } = this;
    return this.matches().filter(
      ({ host, id }) => this.listed.get(host)?.invited && joined?.match.id !== id,
    );
  }

  private show() {
    const { joined } = this;
    this._state.update((state) => ({
      ...state,
      matches: this.matches(),
      invites: state.playing ? [] : this.invites(),
      hosting: state.playing ? undefined : this.hosted?.state(),
      joining:
        joined && !state.playing
          ? {
              match: joined.match,
              status: joined.status,
              reason: joined.reason,
              names: joined.names,
            }
          : undefined,
    }));
  }
}
