import { encodeHashToBase64 } from '@holochain/client';
import type { SignedMatchResult } from '@theweave/api';
import { describe, expect, it, vi } from 'vitest';
import { answerGame, resultsForGames, unreported, type ZomeMatch } from './signed-results.js';

const key = (n: number) => new Uint8Array(39).fill(n);
const ME = encodeHashToBase64(key(1));
const result = (...points: number[]): SignedMatchResult => ({
  ending: 'finished',
  kills: points,
  points,
});
const match = (...reports: ZomeMatch['reports']): ZomeMatch => ({
  match_hash: key(9),
  terms: {
    match_id: 'a'.repeat(32),
    mode: 'hunted',
    kind: 'versus',
    game_version: '4.7.1',
    started_at: 5_000_000,
    players: reports.map((_, i) => key(i)),
    teams: [],
  },
  status: 'unconfirmed',
  reports,
  outcomes: [],
});

describe('matches that wait for my report', () => {
  it('are those in which all others say the same', () => {
    const r = result(15, 3, 7);
    expect(unreported([match(r, null, result(15, 3, 7))], ME)).toEqual([
      { match_hash: key(9), mode: 'hunted', at: 5000, seat: 1, result: r },
    ]);
  });

  it('are not those that I reported, or that the others do not agree on', () => {
    const r = result(15, 3, 7);
    const matches = [match(r, r, r), match(r, null, null), match(r, null, result(3, 15, 7))];
    expect(unreported(matches, ME)).toEqual([]);
    expect(unreported([match(r, null, r)], encodeHashToBase64(key(8)))).toEqual([]);
  });
});

describe('the results for games', () => {
  it('read only what this computer already has', async () => {
    const call = vi.fn(async () => ({ modes: [], guns: [], disputed: 2 }));
    const results = resultsForGames(call as never, ME);
    await expect(results.record()).resolves.toEqual({ modes: [], guns: [] });
    expect(call).toHaveBeenCalledWith('get_record', { player: key(1), local: true });
  });

  it('have no key for a game whose player has no career, and refuse the rest', async () => {
    await expect(answerGame(undefined, { type: 'signed-results-key' })).resolves.toBeNull();
    await expect(answerGame(undefined, { type: 'signed-results-record' })).rejects.toThrow();
  });
});
