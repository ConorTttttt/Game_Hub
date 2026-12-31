import type { AgentPubKeyB64 } from '@holochain/client';
import type { ToolCompatibilityId } from '@theweave/moss-types';
import type { PartyInvite } from '../lobby/messages.js';
import { MATCH_MODES, type MatchMode } from './modes.js';
import { rosterText, type OpenMatchMessage, type Refusal } from './open-match-messages.js';
import type { HostingState, JoinedParty, OpenMatchesDeps, PlayingState } from './open-matches.js';

const LIST_EVERY_MS = 10_000;
/** How long a player can be silent before their place is free again. */
const SILENT_FOR_MS = 40_000;
const REPEAT_START_FOR_MS = 60_000;
/** More open requests than this are more than a person can answer. */
const MAX_ASKING = 20;

export type HostedParty = JoinedParty & { invite: PartyInvite };

type Settings = {
  game: ToolCompatibilityId;
  mode: MatchMode;
  approve: boolean;
  /** Whether everybody in the lobby sees it, and not only whom I invite. */
  listed: boolean;
  version: string;
};

type HostDeps = Pick<
  OpenMatchesDeps,
  'nickname' | 'audience' | 'hostParty' | 'leaveParty' | 'onGuest'
> & {
  send(message: OpenMatchMessage, to: AgentPubKeyB64[]): Promise<void>;
  onChange(): void;
  onStart(playing: PlayingState): void;
  onFailed(): void;
};

type Seat = {
  nickname: string;
  seenAt: number;
  /** Their key in the game, once they are in the party. */
  key: AgentPubKeyB64 | undefined;
  gotStart: boolean;
};

const newMatchId = (): string =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');

/**
 * A match that I opened. I alone give out the places, one request after the other, so two
 * players can never both get the last one.
 */
export class HostedMatch {
  readonly id = newMatchId();
  private readonly guests = new Map<AgentPubKeyB64, Seat>();
  private readonly asking = new Map<AgentPubKeyB64, { nickname: string; seenAt: number }>();
  private readonly declined = new Set<AgentPubKeyB64>();
  /** Whom I asked to come. They get a place without asking me again. */
  private readonly invited = new Map<AgentPubKeyB64, { nickname: string; declined: boolean }>();
  /** Made for the first guest, so that a match that nobody joins leaves nothing behind. */
  private making: Promise<void> | undefined;
  private mine: HostedParty | undefined;
  private started: { roster: string; names: string[]; at: number } | undefined;
  private ended = false;
  private listedAt = 0;

  constructor(
    private readonly settings: Settings,
    private readonly deps: HostDeps,
  ) {}

  state(): HostingState {
    const { game, mode, approve, listed } = this.settings;
    return {
      id: this.id,
      game,
      mode,
      approve,
      listed,
      guests: [...this.guests].map(([agent, { nickname, key }]) => ({
        agent,
        nickname,
        ready: !!key,
      })),
      asking: [...this.asking].map(([agent, { nickname }]) => ({ agent, nickname })),
      invited: [...this.invited]
        .filter(([agent]) => !this.guests.has(agent))
        .map(([agent, invitation]) => ({ agent, ...invitation })),
      canStart: this.canStart(),
    };
  }

  players(): AgentPubKeyB64[] {
    return [...this.guests.keys(), ...this.asking.keys()];
  }

  /** Takes back an invitation, without a word to the player. */
  uninvite(agent: AgentPubKeyB64) {
    this.invited.delete(agent);
  }

  async askToCome(agent: AgentPubKeyB64, nickname: string) {
    if (this.started || this.ended || this.guests.has(agent)) return;
    this.declined.delete(agent);
    this.invited.set(agent, { nickname, declined: false });
    const asked = this.asking.has(agent);
    this.deps.onChange();
    await (asked ? this.accept(agent) : this.list([agent]));
  }

  /** Those who still think about my invitation. */
  private undecided(): AgentPubKeyB64[] {
    return [...this.invited]
      .filter(([agent, { declined }]) => !declined && !this.guests.has(agent))
      .map(([agent]) => agent);
  }

  /** Tells the lobby, or one player, about the match. */
  async list(to?: AgentPubKeyB64[]) {
    if (!to) this.listedAt = Date.now();
    const everybody = this.settings.listed ? (to ?? (await this.deps.audience())) : [];
    const invited = this.undecided().filter((agent) => !to || to.includes(agent));
    await Promise.all([
      this.describe(
        everybody.filter((agent) => !invited.includes(agent)),
        false,
      ),
      this.describe(invited, true),
    ]);
  }

  private async describe(to: AgentPubKeyB64[], invited: boolean) {
    if (this.ended || this.started) return;
    const { game, mode, approve, version } = this.settings;
    const nickname = this.deps.nickname();
    const taken = this.guests.size + 1;
    await this.deps.send(
      { type: 'match-open', id: this.id, game, mode, version, nickname, taken, approve, invited },
      to,
    );
  }

  /** Takes the match back, unless it began: then the party of the others goes on. */
  async stop() {
    const waiting = this.players();
    const { started } = this;
    this.end();
    if (started) return;
    await this.refuse(waiting, 'gone');
    await this.sayGone();
  }

  /** Ends it without telling anybody. */
  end() {
    this.ended = true;
    if (this.mine && !this.started) this.deps.leaveParty(this.mine.party);
  }

  async accept(agent: AgentPubKeyB64) {
    const asked = this.asking.get(agent);
    if (!asked || this.started) return;
    this.asking.delete(agent);
    if (this.isFull()) await this.refuse([agent], 'full');
    else await this.seat(agent, asked.nickname);
    this.deps.onChange();
  }

  async decline(agent: AgentPubKeyB64) {
    if (this.started || !this.drop(agent)) return;
    this.declined.add(agent);
    await this.refuse([agent], 'declined');
    await this.list();
  }

  async start() {
    if (!this.canStart()) return;
    const { game, mode, version } = this.settings;
    const { party, key } = this.mine!;
    const seats = [...this.guests.values()];
    const players = [key, ...seats.map((s) => s.key!)];
    const names = [this.deps.nickname(), ...seats.map((s) => s.nickname)];
    const roster = rosterText({ id: this.id, mode, version, players });
    this.started = { roster, names, at: Date.now() };
    this.deps.onStart({ id: this.id, game, mode, party, roster, version, players, names, seat: 0 });
    const late = [...this.asking.keys()];
    this.asking.clear();
    await Promise.all([this.sendStart(), this.refuse(late, 'gone'), this.sayGone()]);
  }

  async receive(
    from: AgentPubKeyB64,
    message: Extract<
      OpenMatchMessage,
      { type: 'match-ask' | 'match-here' | 'match-leave' | 'match-got-start' }
    >,
  ) {
    const seat = this.guests.get(from);
    if (seat) seat.seenAt = Date.now();
    switch (message.type) {
      case 'match-ask':
        return this.receiveAsk(from, seat, message.nickname, message.version);
      case 'match-here':
        return this.receiveHere(from, seat, message.key);
      case 'match-leave':
        return this.receiveLeave(from);
      case 'match-got-start':
        if (seat) seat.gotStart = true;
    }
  }

  private async receiveLeave(from: AgentPubKeyB64) {
    if (this.started) return;
    const invitation = this.invited.get(from);
    if (invitation && !invitation.declined) {
      invitation.declined = true;
      this.deps.onChange();
    }
    if (this.drop(from)) await this.list();
  }

  /** Repeats what may have got lost, and frees the places of players who went silent. */
  async tick() {
    const now = Date.now();
    if (this.started) {
      if (now - this.started.at < REPEAT_START_FOR_MS) await this.sendStart();
      return;
    }
    const silent = [...this.guests, ...this.asking]
      .filter(([, { seenAt }]) => now - seenAt > SILENT_FOR_MS)
      .map(([agent]) => agent);
    silent.forEach((agent) => this.drop(agent));
    await this.refuse(silent, 'gone');
    const names = [this.deps.nickname(), ...[...this.guests.values()].map((g) => g.nickname)];
    await this.deps.send({ type: 'match-lobby', id: this.id, names }, [...this.guests.keys()]);
    if (silent.length > 0 || now - this.listedAt >= LIST_EVERY_MS) await this.list();
  }

  private isFull(): boolean {
    return this.guests.size + 1 >= MATCH_MODES[this.settings.mode].most;
  }

  private canStart(): boolean {
    if (this.started || this.ended || !this.mine) return false;
    if (this.guests.size + 1 < MATCH_MODES[this.settings.mode].least) return false;
    return [...this.guests.values()].every((guest) => guest.key);
  }

  private drop(agent: AgentPubKeyB64): boolean {
    const dropped = this.guests.delete(agent) || this.asking.delete(agent);
    if (dropped) this.deps.onChange();
    return dropped;
  }

  private async receiveAsk(
    from: AgentPubKeyB64,
    seat: Seat | undefined,
    nickname: string,
    version: string,
  ) {
    if (this.started) return this.refuse([from], 'gone');
    if (seat) return this.invite(from);
    if (this.declined.has(from)) return this.refuse([from], 'declined');
    const invited = this.invited.has(from);
    // Whoever knows of the match without an invitation does not learn that it is there.
    if (!invited && !this.settings.listed) return this.refuse([from], 'gone');
    if (version !== this.settings.version) return this.refuse([from], 'version');
    if (this.isFull()) return this.refuse([from], 'full');
    if (invited || !this.settings.approve) {
      this.deps.onGuest({ nickname, asks: false }, this.settings.game);
      return this.seat(from, nickname);
    }
    const isNew = !this.asking.has(from);
    if (isNew && this.asking.size >= MAX_ASKING) return;
    this.asking.set(from, { nickname, seenAt: Date.now() });
    if (isNew) this.deps.onGuest({ nickname, asks: true }, this.settings.game);
    this.deps.onChange();
    await this.deps.send({ type: 'match-wait', id: this.id, seated: false }, [from]);
  }

  /** The place is taken before anything is awaited, so that the next request sees it. */
  private async seat(agent: AgentPubKeyB64, nickname: string) {
    this.guests.set(agent, { nickname, seenAt: Date.now(), key: undefined, gotStart: false });
    this.deps.onChange();
    await Promise.all([this.invite(agent), this.list()]);
  }

  private async invite(agent: AgentPubKeyB64) {
    if (this.mine) return this.sendInvite([agent]);
    await this.deps.send({ type: 'match-wait', id: this.id, seated: true }, [agent]);
    if (this.making) return;
    this.making = this.makeParty();
    await this.making;
    // Everybody who took a place while the party was made.
    await this.sendInvite([...this.guests.keys()]);
  }

  private async sendInvite(to: AgentPubKeyB64[]) {
    if (!this.mine || this.ended) return;
    const { invite } = this.mine;
    await this.deps.send({ type: 'match-seat', id: this.id, invite }, to);
  }

  private async makeParty() {
    try {
      const mine = await this.deps.hostParty(this.settings.game, this.deps.nickname());
      if (this.ended) this.deps.leaveParty(mine.party);
      else this.mine = mine;
    } catch (e) {
      console.error('[open matches] The party could not be made', e);
      if (this.ended) return;
      const waiting = this.players();
      this.ended = true;
      this.deps.onFailed();
      await this.refuse(waiting, 'failed');
      await this.sayGone();
    }
  }

  private async receiveHere(
    from: AgentPubKeyB64,
    seat: Seat | undefined,
    key: AgentPubKeyB64 | undefined,
  ) {
    // They lost the place without knowing it.
    if (!seat) return this.refuse([from], 'gone');
    if (this.started || !key || seat.key) return;
    const taken = [this.mine?.key, ...[...this.guests.values()].map((guest) => guest.key)];
    if (taken.includes(key)) return this.decline(from);
    seat.key = key;
    this.deps.onChange();
    if (this.isFull()) await this.start();
  }

  private sendStart(): Promise<void> {
    const waiting = [...this.guests].filter(([, g]) => !g.gotStart).map(([agent]) => agent);
    const { roster, names } = this.started!;
    return this.deps.send({ type: 'match-start', id: this.id, roster, names }, waiting);
  }

  private refuse(agents: AgentPubKeyB64[], reason: Refusal): Promise<void> {
    return this.deps.send({ type: 'match-no', id: this.id, reason }, agents);
  }

  private async sayGone() {
    const everybody = this.settings.listed ? await this.deps.audience() : [];
    const to = [...new Set([...everybody, ...this.invited.keys()])];
    await this.deps.send({ type: 'match-gone', id: this.id }, to);
  }
}
