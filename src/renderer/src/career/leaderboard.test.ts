import { describe, expect, it } from 'vitest';
import { EMPTY_RECORD, totals, winRate, type CareerRecord } from './career-record.js';
import { leaderboard, type Contender } from './leaderboard.js';

const record = (...modes: [CareerRecord['modes'][0]['mode'], number, number, number][]) => ({
  ...EMPTY_RECORD,
  modes: modes.map(([mode, won, lost, kills]) => ({ mode, won, lost, kills, drew: 0 })),
});
const player = (nickname: string, r: CareerRecord): Contender => ({
  agent: nickname,
  nickname,
  me: false,
  record: r,
});
const order = (rows: ReturnType<typeof leaderboard>) => rows.map((r) => [r.nickname, r.rank]);

const ROWAN = player('Rowan', record(['duel', 3, 7, 80], ['coop', 9, 0, 200]));
const FREYA = player('Freya', record(['duel', 2, 0, 20], ['teams', 1, 0, 9]));
const ADA = player('Ada', record(['duel', 5, 5, 60]));
const BO = player('Bo', EMPTY_RECORD);
const ALL = [BO, ROWAN, FREYA, ADA];

describe('the leaderboard', () => {
  it('leaves co-op out at first, and level players share a rank', () => {
    expect(order(leaderboard(ALL, 'versus', 'won'))).toEqual([
      ['Ada', 1],
      ['Freya', 2],
      ['Rowan', 2],
      ['Bo', undefined],
    ]);
  });

  it('ranks by kills and within one mode', () => {
    expect(order(leaderboard(ALL, 'versus', 'kills')).slice(0, 2)).toEqual([
      ['Rowan', 1],
      ['Ada', 2],
    ]);
    expect(order(leaderboard(ALL, 'teams', 'won'))).toEqual([
      ['Freya', 1],
      ['Ada', undefined],
      ['Bo', undefined],
      ['Rowan', undefined],
    ]);
  });

  it('does not let a few lucky wins top the win rates', () => {
    expect(order(leaderboard(ALL, 'versus', 'rate'))).toEqual([
      ['Ada', 1],
      ['Rowan', 2],
      ['Bo', undefined],
      ['Freya', undefined],
    ]);
  });

  it('adds up the modes', () => {
    expect(totals(ROWAN.record, 'all')).toEqual({
      played: 19,
      won: 12,
      drew: 0,
      lost: 7,
      kills: 280,
    });
    expect(winRate(totals(ADA.record, 'versus'))).toBe(0.5);
    expect(winRate(totals(EMPTY_RECORD, 'all'))).toBe(0);
  });
});
