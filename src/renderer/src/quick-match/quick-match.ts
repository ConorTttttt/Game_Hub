import type { AgentPubKeyB64 } from '@holochain/client';
import { get, writable, type Readable } from '@holochain-open-dev/stores';
import type { ToolCompatibilityId } from '@theweave/moss-types';
import type { ReadyParty } from '../lobby/lobby-store.js';
import type { PartyInvite } from '../lobby/messages.js';
import { parseQuickMatchMessage, type QuickMatchMessage } from './quick-match-messages.js';

const TICK_MS = 4_000;
/** Three lost messages. */
const SEEKING_FOR_MS = 14_000;
const ANSWER_WITHIN_MS = 10_000;
/** How long an opponent can be silent before I give up on them. */
const SILENT_FOR_MS = 60_000;
/** With an opponent with whom it did not work, try again only after this time. */
const AVOID_FOR_MS = 60_000;
const TELL_AGAIN_AFTER_MS = 10 * 60_000;

export type Opponent = {
  /** Their key in the lobby. */
  agent: AgentPubKeyB64;
  nickname: string;
};

/** Somebody else who pressed Play now. */
export type Seeker = Opponent & { game: ToolCompatibilityId; since: number; seenAt: number };

/** Two players who found each other, from then until one of them leaves. */
export type Pairing = {
  id: string;
  game: ToolCompatibilityId;
  opponent: Opponent;
  /** Whether I made the party. */
  hosting: boolean;
  /** Undefined until I am in the party with the game. */
  party: (ReadyParty & { key: AgentPubKeyB64 }) | undefined;
  /** The opponent's key in the game. */
  opponentKey: AgentPubKeyB64 | undefined;
  /** The round that is being played. 0 until both are in the game. */
  round: number;
  /** The last round that ended, as the game tells it. */
  finished: number;
  /** The rounds that each of us is ready for. */
  myRound: number;
  theirRound: number;
  /** The opponent left, or has not been heard of for a while. */
  gone: 'left' | 'silent' | undefined;
};

export type QuickMatchState = {
  /** The game that I look for an opponent for, and since when. */
  searching: { game: ToolCompatibilityId; since: number } | undefined;
  pairing: Pairing | undefined;
  seekers: Seeker[];
  /** What went wrong with the last pairing, while I look for the next. */
  problem: 'opponent-gone' | 'setup-failed' | undefined;
};

export type JoinedParty = { party: ReadyParty; key: AgentPubKeyB64 };

export interface QuickMatchDeps {
  myKey(): AgentPubKeyB64 | undefined;
  nickname(): string;
  blocked(): readonly AgentPubKeyB64[];
  /** The players in the lobby as far as I know them, without blocked ones. */
  audience(): Promise<AgentPubKeyB64[]>;
  send(content: string, to: AgentPubKeyB64[]): Promise<void>;
  hostParty(
    game: ToolCompatibilityId,
    nickname: string,
  ): Promise<JoinedParty & { invite: PartyInvite }>;
  joinParty(invite: PartyInvite, game: ToolCompatibilityId, nickname: string): Promise<JoinedParty>;
  openParty(party: ReadyParty): void;
  /** Removes a party that nobody needs any more. */
  leaveParty(party: ReadyParty): void;
  onOpponent(opponent: Opponent, game: ToolCompatibilityId): void;
  /** Whether I want to hear of players who look for this game while I do not. */
  interested(game: ToolCompatibilityId): boolean;
  onSeeker(seeker: Seeker): void;
}

/** Decides for both players alike who makes the party: whoever has waited longer. */
function hosts(mine: { since: number; agent: string }, theirs: { since: number; agent: string }) {
  return mine.since !== theirs.since ? mine.since < theirs.since : mine.agent < theirs.agent;
}

/**
 * Play now: finds somebody who wants the same game, and brings both into a party with it.
 * There is no server that pairs players. Everyone who looks says so to the players in the
 * lobby, and of two who hear each other the one who waited longer proposes the match.
 */
export class QuickMatch {
  private readonly _state = writable<QuickMatchState>({
    searching: undefined,
    pairing: undefined,
    seekers: [],
    problem: undefined,
  });
  readonly state: Readable<QuickMatchState> = this._state;

  private timer: ReturnType<typeof setInterval> | undefined;
  private proposal: { id: string; to: Opponent; at: number } | undefined;
  private invite: PartyInvite | undefined;
  private joining = false;
  private heardAt = 0;
  /** Since when the opponent has been looking, if I heard it. */
  private opponentSince: number | undefined;
  private readonly avoid = new Map<AgentPubKeyB64, { until: number; since: number | undefined }>();
  private readonly toldAt = new Map<ToolCompatibilityId, number>();

  constructor(private readonly deps: QuickMatchDeps) {}

  private get now(): QuickMatchState {
    return get(this._state);
  }

  private patch(change: Partial<QuickMatchState>) {
    this._state.update((state) => ({ ...state, ...change }));
  }

  private patchPairing(change: Partial<Pairing>) {
    const { pairing } = this.now;
    if (pairing) this.patch({ pairing: { ...pairing, ...change } });
  }

  /** Looks for an opponent. Whoever is found can start at once, without being asked. */
  async search(game: ToolCompatibilityId) {
    if (this.now.pairing) await this.leave();
    this.patch({ searching: { game, since: Date.now() }, problem: undefined });
    this.timer ??= setInterval(() => void this.tick(), TICK_MS);
    await this.tick();
  }

  /** Stops looking, also when the match with an opponent is still being set up. */
  async cancelSearch() {
    if (!this.now.searching) return;
    this.patch({ searching: undefined, problem: undefined });
    this.proposal = undefined;
    if (this.now.pairing?.round === 0) await this.leave();
    this.stopIfIdle();
    await this.send({ type: 'unseek' }, await this.deps.audience());
  }

  /** Ends the pairing, if there is one, and goes out of its party. */
  async leave() {
    const { pairing } = this.now;
    if (!pairing) return;
    this.endPairing();
    if (pairing.gone !== 'left') {
      await this.send({ type: 'pair-end', id: pairing.id }, [pairing.opponent.agent]);
    }
  }

  /** Asks for another round, or agrees to it if the opponent asked. */
  async rematch() {
    const { pairing } = this.now;
    if (!pairing || pairing.gone === 'left' || pairing.finished < pairing.round) return;
    this.patchPairing({ myRound: pairing.round + 1 });
    this.startRound();
    await this.sayHere();
  }

  /** What the game of the party has to do: play this round. */
  forGame(
    appletHash: Uint8Array,
    finished: number,
  ): { round: number; first: boolean; opponent: AgentPubKeyB64 } | undefined {
    const { pairing } = this.now;
    const mine = pairing?.party?.appletHash;
    if (!pairing?.opponentKey || !mine || pairing.round === 0) return undefined;
    if (mine.length !== appletHash.length || mine.some((b, i) => b !== appletHash[i])) {
      return undefined;
    }
    if (finished > pairing.finished && finished <= pairing.round) this.patchPairing({ finished });
    // Each player starts every other round.
    const first = pairing.hosting === (pairing.round % 2 === 1);
    return { round: pairing.round, first, opponent: pairing.opponentKey };
  }

  /** Takes in a message of the lobby. Returns whether it was one for Play now. */
  receive(from: AgentPubKeyB64, content: string): boolean {
    const message = parseQuickMatchMessage(content);
    if (!message) return false;
    if (!this.deps.blocked().includes(from)) {
      this.handle(from, message).catch((e) => console.warn('[quick match]', e));
    }
    return true;
  }

  /** I left the lobby, or blocked somebody. */
  async lobbyChanged() {
    const blocked = this.deps.blocked();
    const seekers = this.now.seekers.filter((s) => !blocked.includes(s.agent));
    if (seekers.length < this.now.seekers.length) this.patch({ seekers });
    if (blocked.includes(this.now.pairing?.opponent.agent ?? '')) await this.leave();
  }

  /** Without the lobby nobody can be found or heard. The party of a match remains. */
  lobbyClosed() {
    this.proposal = undefined;
    this.patch({ searching: undefined, seekers: [] });
    if (this.now.pairing?.round === 0) this.endPairing();
    else this.patchPairing({ gone: 'silent' });
    this.stopIfIdle();
  }

  private send(message: QuickMatchMessage, to: AgentPubKeyB64[]): Promise<void> {
    if (to.length === 0) return Promise.resolve();
    // A lost message is repeated, or its absence noticed.
    return this.deps
      .send(JSON.stringify(message), to)
      .catch((e) => console.warn('[quick match] A message could not be sent', e));
  }

  private stopIfIdle() {
    if (this.now.searching || this.now.pairing) return;
    clearInterval(this.timer);
    this.timer = undefined;
  }

  private async tick() {
    const now = Date.now();
    const seekers = this.now.seekers.filter((s) => now - s.seenAt < SEEKING_FOR_MS);
    if (seekers.length < this.now.seekers.length) this.patch({ seekers });
    if (this.now.pairing) await this.keepPairing(now);
    else if (this.now.searching) await this.keepSearching(now);
  }

  private async keepSearching(now: number) {
    if (this.proposal && now - this.proposal.at > ANSWER_WITHIN_MS) {
      const { agent } = this.proposal.to;
      this.proposal = undefined;
      this.avoidFor(agent, this.sinceOf(agent));
    }
    const audience = await this.deps.audience().catch(() => []);
    if (this.now.searching && !this.now.pairing) await this.send(this.seek(), audience);
    for (const seeker of this.now.seekers) await this.meet(seeker);
  }

  private async keepPairing(now: number) {
    const pairing = this.now.pairing!;
    if (pairing.gone === 'left') return;
    if (now - this.heardAt > SILENT_FOR_MS) {
      if (pairing.round === 0) {
        await this.searchOn('opponent-gone');
        return;
      }
      if (!pairing.gone) this.patchPairing({ gone: 'silent' });
    }
    await this.sayHere();
    if (this.invite && pairing.hosting && pairing.theirRound === 0) {
      const { id, opponent } = pairing;
      await this.send({ type: 'pair-invite', id, invite: this.invite }, [opponent.agent]);
    }
  }

  private seek(): QuickMatchMessage {
    const { game, since } = this.now.searching!;
    return { type: 'seek', game, nickname: this.deps.nickname(), since };
  }

  private async sayHere() {
    const { pairing } = this.now;
    if (!pairing) return;
    const { id, myRound, party, opponent } = pairing;
    await this.send({ type: 'pair-here', id, round: myRound, key: party?.key }, [opponent.agent]);
  }

  private async handle(from: AgentPubKeyB64, message: QuickMatchMessage) {
    switch (message.type) {
      case 'seek': {
        const { game, nickname, since } = message;
        return this.receiveSeek({ agent: from, nickname, game, since, seenAt: Date.now() });
      }
      case 'unseek':
        this.dropSeeker(from);
        return;
      case 'pair':
        return this.receiveProposal(from, message);
      case 'pair-yes':
        return this.receiveYes(from, message.id);
      case 'pair-no':
        if (this.proposal?.id === message.id && this.proposal.to.agent === from) {
          this.proposal = undefined;
        }
        return;
    }
    const { pairing } = this.now;
    if (pairing?.id !== message.id || pairing.opponent.agent !== from) {
      // The other may not know that I am out. An end is never answered, so this stops.
      if (message.type !== 'pair-end')
        await this.send({ type: 'pair-end', id: message.id }, [from]);
      return;
    }
    this.heardAt = Date.now();
    switch (message.type) {
      case 'pair-invite':
        return this.join(pairing, message.invite);
      case 'pair-here':
        this.patchPairing({
          theirRound: Math.max(pairing.theirRound, message.round),
          opponentKey: pairing.opponentKey ?? message.key,
          gone: pairing.gone === 'silent' ? undefined : pairing.gone,
        });
        this.startRound();
        return;
      case 'pair-end':
        if (pairing.round === 0) return this.searchOn('opponent-gone');
        this.patchPairing({ gone: 'left' });
    }
  }

  private sinceOf(agent: AgentPubKeyB64): number | undefined {
    return this.now.seekers.find((s) => s.agent === agent)?.since;
  }

  private avoidFor(agent: AgentPubKeyB64, since: number | undefined) {
    this.avoid.set(agent, { until: Date.now() + AVOID_FOR_MS, since });
  }

  /** A player who pressed Play now again gets another chance at once. */
  private avoids({ agent, since }: Seeker): boolean {
    const avoided = this.avoid.get(agent);
    return !!avoided && avoided.until > Date.now() && avoided.since === since;
  }

  private dropSeeker(agent: AgentPubKeyB64) {
    this.patch({ seekers: this.now.seekers.filter((s) => s.agent !== agent) });
  }

  private async receiveSeek(seeker: Seeker) {
    const others = this.now.seekers.filter((s) => s.agent !== seeker.agent);
    this.patch({ seekers: [...others, seeker] });
    const { searching, pairing } = this.now;
    if (!searching && !pairing) {
      // While I do not look myself, nothing else takes old ones away.
      setTimeout(() => this.dropOldSeekers(), SEEKING_FOR_MS);
      const last = this.toldAt.get(seeker.game) ?? 0;
      if (Date.now() - last < TELL_AGAIN_AFTER_MS || !this.deps.interested(seeker.game)) return;
      this.toldAt.set(seeker.game, Date.now());
      this.deps.onSeeker(seeker);
      return;
    }
    if (searching && !pairing) await this.meet(seeker);
  }

  private dropOldSeekers() {
    const seekers = this.now.seekers.filter((s) => Date.now() - s.seenAt < SEEKING_FOR_MS);
    if (seekers.length < this.now.seekers.length) this.patch({ seekers });
  }

  /** Proposes a match to a player who looks for the same, or has them propose it. */
  private async meet(seeker: Seeker) {
    const { searching, pairing } = this.now;
    const agent = this.deps.myKey();
    if (!searching || pairing || this.proposal || !agent) return;
    if (seeker.game !== searching.game || this.avoids(seeker)) return;
    if (!hosts({ since: searching.since, agent }, seeker)) {
      // They can only propose once they know of me.
      await this.send(this.seek(), [seeker.agent]);
      return;
    }
    const id = crypto.randomUUID();
    this.proposal = { id, to: seeker, at: Date.now() };
    await this.send({ type: 'pair', id, game: searching.game, nickname: this.deps.nickname() }, [
      seeker.agent,
    ]);
  }

  private async receiveProposal(
    from: AgentPubKeyB64,
    { id, game, nickname }: Extract<QuickMatchMessage, { type: 'pair' }>,
  ) {
    const { searching, pairing } = this.now;
    if (pairing?.id === id) return;
    const free = searching?.game === game && !pairing;
    if (!free || (this.proposal && !this.yieldsTo(from))) {
      await this.send({ type: 'pair-no', id }, [from]);
      return;
    }
    this.pair({ id, game, opponent: { agent: from, nickname }, hosting: false });
    await this.send({ type: 'pair-yes', id }, [from]);
  }

  /** When two propose to each other at once, the proposal of the lower key counts. */
  private yieldsTo(from: AgentPubKeyB64): boolean {
    return this.proposal?.to.agent === from && from < (this.deps.myKey() ?? '');
  }

  private async receiveYes(from: AgentPubKeyB64, id: string) {
    const { proposal } = this;
    const { searching, pairing } = this.now;
    if (pairing?.id === id) return;
    if (!proposal || proposal.id !== id || proposal.to.agent !== from || !searching || pairing) {
      await this.send({ type: 'pair-end', id }, [from]);
      return;
    }
    const { agent, nickname } = proposal.to;
    this.pair({ id, game: searching.game, opponent: { agent, nickname }, hosting: true });
    await this.setUp(id, async () => {
      const { party, key, invite } = await this.deps.hostParty(
        searching.game,
        this.deps.nickname(),
      );
      if (this.now.pairing?.id === id) this.invite = invite;
      return { party, key };
    });
  }

  private pair(pairing: Pick<Pairing, 'id' | 'game' | 'opponent' | 'hosting'>) {
    this.proposal = undefined;
    this.invite = undefined;
    this.joining = false;
    this.heardAt = Date.now();
    this.opponentSince = this.sinceOf(pairing.opponent.agent);
    this.dropSeeker(pairing.opponent.agent);
    this.patch({
      problem: undefined,
      pairing: {
        ...pairing,
        party: undefined,
        opponentKey: undefined,
        round: 0,
        finished: 0,
        myRound: 0,
        theirRound: 0,
        gone: undefined,
      },
    });
    this.deps.onOpponent(pairing.opponent, pairing.game);
  }

  private async join({ id, game, hosting, party }: Pairing, invite: PartyInvite) {
    if (hosting || party || this.joining) return;
    this.joining = true;
    await this.setUp(id, () => this.deps.joinParty(invite, game, this.deps.nickname()));
  }

  private async setUp(id: string, makeParty: () => Promise<JoinedParty>) {
    try {
      const { party, key } = await makeParty();
      if (this.now.pairing?.id !== id) {
        this.deps.leaveParty(party);
        return;
      }
      this.patchPairing({ party: { ...party, key }, myRound: 1 });
    } catch (e) {
      console.error('[quick match] The party could not be set up', e);
      if (this.now.pairing?.id !== id) return;
      const { agent } = this.now.pairing.opponent;
      await this.searchOn('setup-failed');
      await this.send({ type: 'pair-end', id }, [agent]);
      return;
    }
    this.startRound();
    await this.keepPairing(Date.now());
  }

  /** Starts the next round once both of us are ready for it. */
  private startRound() {
    const { pairing } = this.now;
    if (!pairing?.party || !pairing.opponentKey) return;
    const round = Math.min(pairing.myRound, pairing.theirRound);
    if (round <= pairing.round) return;
    this.patchPairing({ round });
    if (round > 1) return;
    this.patch({ searching: undefined });
    this.deps.openParty(pairing.party);
  }

  /** The pairing came to nothing, so I am back in the queue where I was. */
  private async searchOn(problem: QuickMatchState['problem']) {
    const { pairing } = this.now;
    if (pairing) this.avoidFor(pairing.opponent.agent, this.opponentSince);
    this.endPairing();
    if (!this.now.searching) return;
    this.patch({ problem });
    await this.tick();
  }

  private endPairing() {
    const { pairing } = this.now;
    this.invite = undefined;
    this.joining = false;
    this.patch({ pairing: undefined });
    if (pairing?.party) this.deps.leaveParty(pairing.party);
    this.stopIfIdle();
  }
}
