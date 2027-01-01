import type { AgentPubKeyB64 } from '@holochain/client';
import {
  totals,
  winRate,
  type CareerRecord,
  type ModeFilter,
  type Totals,
} from './career-record.js';

export type RankBy = 'won' | 'kills' | 'rate';

/** With fewer matches, one lucky win would top the table of win rates. */
export const RATE_FROM = 5;

export type Contender = {
  /** Their key in the lobby. */
  agent: AgentPubKeyB64;
  nickname: string;
  me: boolean;
  record: CareerRecord;
};

export type Row = Contender & {
  totals: Totals;
  /** Players who are level share a rank. Undefined: too few matches for this table. */
  rank: number | undefined;
};

const score = ({ won, kills, ...rest }: Totals, by: RankBy): number =>
  by === 'rate' ? winRate({ won, kills, ...rest }) : by === 'won' ? won : kills;

/** Everybody in order, the best first. Level players come in the order of their names. */
export function leaderboard(contenders: Contender[], filter: ModeFilter, by: RankBy): Row[] {
  const rows = contenders.map((c) => ({ ...c, totals: totals(c.record, filter) }));
  const counts = ({ totals: t }: { totals: Totals }) => t.played >= (by === 'rate' ? RATE_FROM : 1);
  const byName = (a: Contender, b: Contender) =>
    a.nickname.localeCompare(b.nickname, undefined, { sensitivity: 'base' }) ||
    (a.agent < b.agent ? -1 : 1);
  const ranked = rows
    .filter(counts)
    .sort((a, b) => score(b.totals, by) - score(a.totals, by) || byName(a, b));
  const others = rows.filter((row) => !counts(row)).sort(byName);
  return [
    ...ranked.map((row) => ({
      ...row,
      rank: 1 + ranked.filter((r) => score(r.totals, by) > score(row.totals, by)).length,
    })),
    ...others.map((row) => ({ ...row, rank: undefined })),
  ];
}
