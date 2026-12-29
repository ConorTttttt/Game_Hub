import type { DnaHashB64 } from '@holochain/client';
import type { UnifiedToolEntry } from '../types.js';

/** The parties that have a game, whichever version line of it they use. */
export function partiesWithGame(
  game: UnifiedToolEntry,
  partiesByTool: Record<string, DnaHashB64[]>,
): DnaHashB64[] {
  const parties = new Set<DnaHashB64>();
  for (const branch of game.versionBranches.values()) {
    for (const party of partiesByTool[branch.toolCompatibilityId] ?? []) parties.add(party);
  }
  return [...parties];
}

/** Every tag of the games, sorted, for the filter row. */
export function gameTags(games: UnifiedToolEntry[]): string[] {
  return [...new Set(games.flatMap((game) => game.tags))].sort((a, b) => a.localeCompare(b));
}

/** The games that carry the tag, if one is chosen, and match what was typed. */
export function filterGames(
  games: UnifiedToolEntry[],
  { tag, text }: { tag: string; text: string },
): UnifiedToolEntry[] {
  const wanted = text.trim().toLowerCase();
  return games.filter(
    (game) =>
      (!tag || game.tags.includes(tag)) &&
      [game.title, game.subtitle, ...game.tags].some((s) => s.toLowerCase().includes(wanted)),
  );
}
