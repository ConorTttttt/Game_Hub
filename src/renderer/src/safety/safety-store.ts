import type { AgentPubKeyB64, DnaHashB64 } from '@holochain/client';
import { derived, get, writable, type Readable } from '@holochain-open-dev/stores';
import { NO_WORD_FILTER, wordMask, type Mask, type WordFilter } from './word-filter.js';

/** Players have one key in the lobby and another one in all their parties. */
export type Place = 'lobby' | 'party';

/** Something that a player wrote, with the time if it is known. */
export type Statement = { text: string; at?: number };

/** The player whom I am about to block or report. */
export type SafetySubject = {
  place: Place;
  agent: AgentPubKeyB64;
  nickname: string;
  party?: { dnaHash: DnaHashB64; name: string };
  said: readonly Statement[];
};

export type BlockedMember = { agent: AgentPubKeyB64; nickname: string; at: number };

export const REPORT_REASONS = ['harassment', 'cheating', 'spam', 'name', 'other'] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

export type PlayerReport = {
  id: string;
  at: number;
  player: Omit<SafetySubject, 'said'>;
  reason: ReportReason;
  note: string;
  said: Statement[];
  /** The moderators who confirmed it. Undefined if it is only for me. */
  receivedBy?: AgentPubKeyB64[];
};

/** A report as a moderator got it. Only the sender vouches for what it says. */
export type ReceivedReport = {
  report: PlayerReport;
  from: AgentPubKeyB64;
  nickname: string;
};

export type SafetySettings = {
  /** Blocked in every party. The lobby keeps its own list. */
  blockedMembers: BlockedMember[];
  wordFilter: WordFilter;
  /** Newest first. */
  reports: PlayerReport[];
  /** What other players sent me as a moderator, newest first. */
  inbox: ReceivedReport[];
  /** Reports that I deleted from the inbox, so that they do not come back. */
  handled: string[];
};

export const NO_SAFETY: SafetySettings = {
  blockedMembers: [],
  wordFilter: NO_WORD_FILTER,
  reports: [],
  inbox: [],
  handled: [],
};

export const MAX_REPORTS = 100;
export const MAX_NOTE = 1000;
const MAX_INBOX = 300;
/** So that one player cannot fill the inbox. */
export const MAX_INBOX_PER_PLAYER = 10;
const MAX_HANDLED = 1000;
export const MAX_STATEMENTS = 20;
export const MAX_STATEMENT = 500;

export interface SafetyDeps {
  load(): SafetySettings;
  save(settings: SafetySettings): void;
  lobby: {
    state: Readable<{
      settings: { friends: { agent: AgentPubKeyB64; partyKey?: AgentPubKeyB64 }[] };
    }>;
    block(agent: AgentPubKeyB64, nickname: string): void;
  };
  /** Ends what I have in common with a member now, such as a voice call. */
  forgetMember(agent: AgentPubKeyB64): void;
}

const inboxId = ({ from, report }: ReceivedReport) => `${from}/${report.id}`;

export const shorten = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max)}…` : text;

/** Whom and what I do not want to see, and my reports. All of it stays on this computer. */
export class SafetyStore {
  private readonly _state = writable<SafetySettings>(NO_SAFETY);
  readonly state: Readable<SafetySettings> = this._state;
  /** Covers the filtered words in what others wrote. */
  readonly mask: Readable<Mask> = derived(this._state, ({ wordFilter }) => wordMask(wordFilter));

  constructor(private readonly deps: SafetyDeps) {
    this._state.set(deps.load());
  }

  private save(change: Partial<SafetySettings>) {
    const settings = { ...get(this._state), ...change };
    this.deps.save(settings);
    this._state.set(settings);
  }

  /** Blocks a player here, and also in the other place if I know who they are there. */
  block({ place, agent, nickname }: SafetySubject) {
    const { friends } = get(this.deps.lobby.state).settings;
    const known = friends.find((f) => (place === 'lobby' ? f.agent : f.partyKey) === agent);
    const lobbyKey = place === 'lobby' ? agent : known?.agent;
    const partyKey = place === 'party' ? agent : known?.partyKey;
    if (partyKey) this.blockMember(partyKey, nickname);
    if (lobbyKey) this.deps.lobby.block(lobbyKey, nickname);
  }

  private blockMember(agent: AgentPubKeyB64, nickname: string) {
    if (this.isMemberBlocked(agent)) return;
    const { blockedMembers } = get(this._state);
    this.save({ blockedMembers: [...blockedMembers, { agent, nickname, at: Date.now() }] });
    this.deps.forgetMember(agent);
  }

  unblockMember(agent: AgentPubKeyB64) {
    const { blockedMembers } = get(this._state);
    this.save({ blockedMembers: blockedMembers.filter((b) => b.agent !== agent) });
  }

  isMemberBlocked(agent: AgentPubKeyB64): boolean {
    return get(this._state).blockedMembers.some((b) => b.agent === agent);
  }

  setWordFilter(change: Partial<WordFilter>) {
    this.save({ wordFilter: { ...get(this._state).wordFilter, ...change } });
  }

  /** Keeps a report. With `send`, moderators get it too. */
  report({ said, ...player }: SafetySubject, reason: ReportReason, note: string, send: boolean) {
    const report: PlayerReport = {
      id: crypto.randomUUID(),
      at: Date.now(),
      player,
      reason,
      note: shorten(note.trim(), MAX_NOTE),
      said: said
        .slice(-MAX_STATEMENTS)
        .map((statement) => ({ ...statement, text: shorten(statement.text, MAX_STATEMENT) })),
      ...(send ? { receivedBy: [] } : {}),
    };
    this.save({ reports: [report, ...get(this._state).reports].slice(0, MAX_REPORTS) });
  }

  private changeReport(id: string, change: (report: PlayerReport) => PlayerReport) {
    this.save({ reports: get(this._state).reports.map((r) => (r.id === id ? change(r) : r)) });
  }

  /** Lets moderators have a report that I kept for myself. */
  sendReport(id: string) {
    this.changeReport(id, (report) => ({ receivedBy: [], ...report }));
  }

  confirmReport(id: string, moderator: AgentPubKeyB64) {
    this.changeReport(id, (report) =>
      report.receivedBy && !report.receivedBy.includes(moderator)
        ? { ...report, receivedBy: [...report.receivedBy, moderator] }
        : report,
    );
  }

  /** `full`: it is not kept, so the sender has to try again later. */
  receiveReport(received: ReceivedReport): 'new' | 'known' | 'full' {
    const { inbox, handled } = get(this._state);
    const id = inboxId(received);
    if (handled.includes(id) || inbox.some((r) => inboxId(r) === id)) return 'known';
    const fromSame = inbox.filter((r) => r.from === received.from).length;
    if (inbox.length >= MAX_INBOX || fromSame >= MAX_INBOX_PER_PLAYER) return 'full';
    this.save({ inbox: [received, ...inbox] });
    return 'new';
  }

  deleteReceived(received: ReceivedReport) {
    const { inbox, handled } = get(this._state);
    const id = inboxId(received);
    this.save({
      inbox: inbox.filter((r) => inboxId(r) !== id),
      handled: [...handled, id].slice(-MAX_HANDLED),
    });
  }

  deleteReport(id: string) {
    this.save({ reports: get(this._state).reports.filter((r) => r.id !== id) });
  }
}
