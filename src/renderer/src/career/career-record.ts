import type { AgentPubKeyB64 } from '@holochain/client';
import type { MatchMode } from '../open-matches/modes.js';

export type ModeRecord = {
  mode: MatchMode;
  won: number;
  drew: number;
  lost: number;
  kills: number;
};
export type GunKills = { gun: string; kills: number };

/** What the signed results say about one player. Only matches that all players confirmed count. */
export type CareerRecord = {
  /** Without the modes that they never finished a match in. */
  modes: ModeRecord[];
  /** The favourite first. */
  guns: GunKills[];
  cutShort: number;
  disputed: number;
  unconfirmed: number;
  /** Of the unconfirmed ones, those that the others reported and this player did not. */
  missingReports: number;
};

export type CareerMatch = {
  id: string;
  mode: MatchMode;
  /** In milliseconds. */
  at: number;
  status: 'confirmed' | 'cut_short' | 'disputed' | 'unconfirmed';
  /** Undefined unless the match is confirmed. */
  outcome: 'won' | 'drew' | 'lost' | undefined;
  myKills: number | undefined;
  others: { player: AgentPubKeyB64; kills: number | undefined; withMe: boolean }[];
};

export const EMPTY_RECORD: CareerRecord = {
  modes: [],
  guns: [],
  cutShort: 0,
  disputed: 0,
  unconfirmed: 0,
  missingReports: 0,
};

export type Totals = { played: number; won: number; drew: number; lost: number; kills: number };

/** `versus`: all modes in which players fight each other, so that co-op missions do not add wins. */
export type ModeFilter = 'versus' | MatchMode;

export function totals({ modes }: CareerRecord, filter: ModeFilter | 'all'): Totals {
  const sum: Totals = { played: 0, won: 0, drew: 0, lost: 0, kills: 0 };
  for (const { mode, won, drew, lost, kills } of modes) {
    const counts = filter === 'all' || (filter === 'versus' ? mode !== 'coop' : mode === filter);
    if (!counts) continue;
    sum.won += won;
    sum.drew += drew;
    sum.lost += lost;
    sum.kills += kills;
    sum.played += won + drew + lost;
  }
  return sum;
}

export const winRate = ({ won, played }: Totals): number => (played > 0 ? won / played : 0);

/** The names of the guns as the game shows them. They are names, so they are not translated. */
const GUNS: Record<string, string> = {
  rifle: 'M4 Carbine',
  shotgun: 'KS-12 Pump',
  pistol: 'P-9 Sidearm',
  sniper: 'SR-7 Longbow',
  wr62: 'WR-62 Walnut',
  ds12: 'DS-12 Drum',
  h50: 'H-50 Hammer',
  q9: 'Q-9 Whisper',
  sa8: 'SA-8 Hush',
};

/** A gun that this version does not know yet keeps its id. */
export const gunName = (id: string): string => GUNS[id] ?? id;
