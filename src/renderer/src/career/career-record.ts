import type { AgentPubKeyB64 } from '@holochain/client';

export type ModeRecord = {
  /** Also modes that this version does not know yet. */
  mode: string;
  /** Against each other, or all together against the computer. */
  kind: 'versus' | 'together';
  won: number;
  drew: number;
  lost: number;
  /** Played to the end, in a mode that nobody wins or loses. */
  finished: number;
  kills: number;
  /** The most points that the player's side ever had. In Survival, the waves. */
  best: number;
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
  mode: string;
  /** In milliseconds. */
  at: number;
  status: 'confirmed' | 'cut_short' | 'disputed' | 'unconfirmed';
  /** Undefined unless the match is confirmed. */
  outcome: 'won' | 'drew' | 'lost' | 'finished' | undefined;
  myKills: number | undefined;
  /** The points of my side, and the most that another side had. Undefined without a result. */
  points: { mine: number; best: number | undefined } | undefined;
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

export type Totals = {
  played: number;
  won: number;
  drew: number;
  lost: number;
  kills: number;
  best: number;
};

/** `all`, or `versus`: the modes in which players fight each other. Otherwise the id of a mode. */
export type ModeFilter = string;

export function totals({ modes }: CareerRecord, filter: ModeFilter): Totals {
  const sum: Totals = { played: 0, won: 0, drew: 0, lost: 0, kills: 0, best: 0 };
  for (const { mode, kind, won, drew, lost, finished, kills, best } of modes) {
    const counts = filter === 'all' || (filter === 'versus' ? kind === 'versus' : mode === filter);
    if (!counts) continue;
    sum.won += won;
    sum.drew += drew;
    sum.lost += lost;
    sum.kills += kills;
    sum.played += won + drew + lost + finished;
    sum.best = Math.max(sum.best, best);
  }
  return sum;
}

/** Of the matches that somebody can win. */
export function winRate({ won, drew, lost }: Totals): number | undefined {
  const decided = won + drew + lost;
  return decided > 0 ? won / decided : undefined;
}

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
  grenade: 'Grenade',
  knife: 'Knife',
};

/** A gun that this version does not know yet keeps its id. */
export const gunName = (id: string): string => GUNS[id] ?? id;
