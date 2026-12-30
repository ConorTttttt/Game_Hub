import type { AgentPubKeyB64 } from '@holochain/client';
import { get, writable, type Readable } from '@holochain-open-dev/stores';
import type { ToolCompatibilityId } from '@theweave/moss-types';
import { achievements, type Achievement } from './achievements.js';
import {
  cleanPlayers,
  isMatchId,
  parseMatchMessage,
  parseStatement,
  sameResult,
  type MatchMessage,
  type MatchStatement,
  type Placement,
  type SignedStatement,
} from './match-statement.js';
import {
  agrees,
  playedMatch,
  recordId,
  type MatchRecord,
  type PlayedMatch,
} from './played-match.js';
import { rate, START_RATING, type Ratings } from './ratings.js';

const ASK_AGAIN_EVERY_MS = 30_000;
/** So that a long list of open matches does not flood a party. */
const ASK_AT_ONCE = 10;
/** Whoever has not confirmed a match by then most likely never will. */
const ASK_FOR_MS = 30 * 24 * 60 * 60_000;
/** Statements about matches that my own game has not reported, per sender. */
const MAX_EARLY = 20;

/** A statement that came before my own copy of the game reported the match. */
type EarlyStatement = { id: string; from: AgentPubKeyB64; statement: SignedStatement };

export type SavedMatches = { records: MatchRecord[]; early: EarlyStatement[] };

/** What a game says about a match, with what Game Hub knows about the game. */
export type MatchReport = {
  game: ToolCompatibilityId;
  title: string;
  group: string;
  me: AgentPubKeyB64;
  match: string;
  players: Placement[];
  names: Record<AgentPubKeyB64, string>;
  /** In milliseconds. Undefined: the match has just ended. */
  startedAt: number | undefined;
};

export interface MatchDeps {
  load(): Promise<SavedMatches | undefined>;
  save(matches: SavedMatches): Promise<void>;
  publicKey(): Promise<string>;
  sign(text: string): Promise<string>;
  verify(statement: SignedStatement, key: string): Promise<boolean>;
  /** Sends to members of a party who are there now. */
  send(group: string, to: AgentPubKeyB64[], content: string): Promise<void>;
  /** The members of the party who can be reached now. */
  online(group: string): Promise<AgentPubKeyB64[]>;
  onUnlocked(achievement: Achievement): void;
}

export type MatchesState = {
  /** Newest first. */
  matches: PlayedMatch[];
  ratings: Ratings;
  achievements: Achievement[];
};

function derive(records: MatchRecord[]): MatchesState {
  const matches = records.map(playedMatch).sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
  const confirmed = matches.filter((m) => m.status === 'confirmed');
  const ratings = rate(confirmed);
  return {
    matches: matches.reverse(),
    ratings,
    achievements: achievements(confirmed, ratings),
  };
}

/**
 * My matches in all games. They are kept on this computer, and only the players of a match
 * are told its result. Ratings and achievements are worked out from the matches each time,
 * so changing their rules needs no change to what is kept.
 */
export class MatchStore {
  private saved: SavedMatches = { records: [], early: [] };
  private readonly _state = writable<MatchesState>(derive([]));
  readonly state: Readable<MatchesState> = this._state;

  private timer: ReturnType<typeof setInterval> | undefined;
  /** Changes run one after the other, because each waits for signatures in between. */
  private last: Promise<unknown>;

  constructor(private readonly deps: MatchDeps) {
    this.last = this.load();
  }

  private async load() {
    try {
      this.saved = (await this.deps.load()) ?? this.saved;
      this._state.set(derive(this.saved.records));
    } catch (e) {
      console.error('[matches] The match history could not be read', e);
    }
  }

  private inTurn<T>(task: () => Promise<T>): Promise<T> {
    const run = this.last.then(task);
    this.last = run.catch(() => {});
    return run;
  }

  /** Keeps asking players who have not confirmed a match yet. */
  start() {
    this.timer ??= setInterval(() => {
      this.askAgain().catch((e) => console.warn('[matches]', e));
    }, ASK_AGAIN_EVERY_MS);
  }

  stop() {
    clearInterval(this.timer);
    this.timer = undefined;
  }

  /** Takes in the result of a match. Reporting the same result again changes nothing. */
  report(report: MatchReport): Promise<void> {
    return this.inTurn(async () => {
      const { game, group, match, me, title, names } = report;
      const players = cleanPlayers(report.players);
      if (!players?.some((p) => p.agent === me) || !isMatchId(match)) {
        throw new Error('This is not a valid match result.');
      }
      const id = recordId(group, game, match);
      const known = this.record(id);
      if (known && sameResult(known.players, players)) return;

      const at = known?.at ?? Math.min(report.startedAt ?? Date.now(), Date.now());
      const statement: MatchStatement = {
        v: 1,
        game,
        match,
        agent: me,
        key: await this.deps.publicKey(),
        players,
        rating: Math.round(this.ratingBefore(game, at, id)),
        at,
      };
      const text = JSON.stringify(statement);
      const mine = { text, signature: await this.deps.sign(text) };
      const statements = { ...known?.statements, [me]: mine };
      for (const early of this.saved.early) {
        if (early.id === id) statements[early.from] = early.statement;
      }
      const record = { id, game, title, group, match, me, at, players, names, statements };
      await this.keep(
        record,
        this.saved.early.filter((e) => e.id !== id),
      );
      await this.tell(record, this.others(record), true);
    });
  }

  /** Takes in what a member of a party sent on the match stream. */
  receive(group: string, me: AgentPubKeyB64, from: AgentPubKeyB64, content: string): Promise<void> {
    return this.inTurn(async () => {
      const message = parseMatchMessage(content);
      const statement = message && parseStatement(message.statement.text);
      // Nobody can speak for somebody else or tell me about matches that I was not in.
      if (!statement || statement.agent !== from || from === me) return;
      if (!statement.players.some((p) => p.agent === me)) return;
      if (!(await this.deps.verify(message.statement, statement.key))) return;

      const id = recordId(group, statement.game, statement.match);
      const record = this.record(id);
      if (!record) {
        await this.keepEarly({ id, from, statement: message.statement });
        return;
      }
      if (!record.players.some((p) => p.agent === from)) return;
      // Once we agree, nobody can take their word back.
      if (!agrees(record, from)) {
        const statements = { ...record.statements, [from]: message.statement };
        await this.keep({ ...record, statements }, this.saved.early);
      }
      if (message.ask) await this.tell(record, [from], false);
    });
  }

  private record(id: string): MatchRecord | undefined {
    return this.saved.records.find((r) => r.id === id);
  }

  private others({ players, me }: MatchRecord): AgentPubKeyB64[] {
    return players.map((p) => p.agent).filter((agent) => agent !== me);
  }

  /** My rating in a game at a time, without the match `except`. */
  private ratingBefore(game: ToolCompatibilityId, at: number, except: string): number {
    const earlier = this.saved.records.filter(
      (r) => r.game === game && r.at < at && r.id !== except,
    );
    return derive(earlier).ratings.byGame.get(game)?.rating ?? START_RATING;
  }

  private async keep(record: MatchRecord, early: EarlyStatement[]) {
    const others = this.saved.records.filter((r) => r.id !== record.id);
    const before = get(this._state).achievements;
    await this.save({ records: [...others, record], early });
    const after = derive(this.saved.records);
    this._state.set(after);
    after.achievements
      .filter((a, i) => a.unlockedAt !== undefined && before[i].unlockedAt === undefined)
      .forEach((a) => this.deps.onUnlocked(a));
  }

  private async keepEarly(statement: EarlyStatement) {
    const { id, from } = statement;
    const early = this.saved.early.filter((e) => e.id !== id || e.from !== from);
    const fromSender = early.filter((e) => e.from === from);
    const dropped = fromSender.length >= MAX_EARLY ? fromSender[0] : undefined;
    const kept = [...early.filter((e) => e !== dropped), statement];
    await this.save({ ...this.saved, early: kept });
  }

  private async save(saved: SavedMatches) {
    await this.deps.save(saved);
    this.saved = saved;
  }

  /** A player who does not hear this is asked again later. */
  private async tell(record: MatchRecord, to: AgentPubKeyB64[], ask: boolean) {
    const message: MatchMessage = { statement: record.statements[record.me], ask };
    await this.deps
      .send(record.group, to, JSON.stringify(message))
      .catch((e) => console.warn('[matches] A result could not be sent', e));
  }

  async askAgain() {
    await this.last;
    const open = this.saved.records
      .filter((r) => Date.now() - r.at < ASK_FOR_MS && !this.others(r).every((a) => agrees(r, a)))
      .sort((a, b) => b.at - a.at);
    for (const group of new Set(open.map((r) => r.group))) {
      const online = await this.deps.online(group);
      const reachable = open
        .filter((r) => r.group === group)
        .map((record) => ({
          record,
          to: this.others(record).filter((a) => !agrees(record, a) && online.includes(a)),
        }))
        .filter(({ to }) => to.length > 0);
      for (const { record, to } of reachable.slice(0, ASK_AT_ONCE)) {
        await this.tell(record, to, true);
      }
    }
  }
}
