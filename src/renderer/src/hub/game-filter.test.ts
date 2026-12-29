import { describe, expect, it } from 'vitest';
import type { UnifiedToolEntry } from '../types.js';
import { filterGames, gameTags, partiesWithGame } from './game-filter.js';

const game = (title: string, tags: string[], ids: string[] = []): UnifiedToolEntry =>
  ({
    title,
    subtitle: `about ${title}`,
    tags,
    versionBranches: new Map(ids.map((id) => [id, { toolCompatibilityId: id }])),
  }) as unknown as UnifiedToolEntry;

const salvo = game('Salvo', ['strategy', 'turn-based'], ['salvo-1', 'salvo-2']);
const imposter = game('Imposter', ['party'], ['imposter-1']);

describe('game filter', () => {
  it('lists each tag once, sorted', () => {
    expect(gameTags([salvo, imposter, salvo])).toEqual(['party', 'strategy', 'turn-based']);
  });

  it('filters by tag and by text together', () => {
    const games = [salvo, imposter];
    expect(filterGames(games, { tag: '', text: '' })).toEqual(games);
    expect(filterGames(games, { tag: 'party', text: '' })).toEqual([imposter]);
    expect(filterGames(games, { tag: '', text: ' SALV ' })).toEqual([salvo]);
    expect(filterGames(games, { tag: 'party', text: 'salvo' })).toEqual([]);
  });

  it('finds the parties of every version line once', () => {
    const parties = { 'salvo-1': ['a', 'b'], 'salvo-2': ['b'], other: ['c'] };
    expect(partiesWithGame(salvo, parties)).toEqual(['a', 'b']);
    expect(partiesWithGame(imposter, parties)).toEqual([]);
  });
});
