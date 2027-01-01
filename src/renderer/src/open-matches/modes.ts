import type { ToolCompatibilityId } from '@theweave/moss-types';

/** Players in a match, its host included. */
export const MATCH_MODES = {
  duel: { least: 2, most: 2 },
  coop: { least: 2, most: 2 },
  gun_game: { least: 2, most: 2 },
  teams: { least: 4, most: 4 },
  hold: { least: 4, most: 4 },
  charge: { least: 4, most: 4 },
  case: { least: 4, most: 4 },
  free_for_all: { least: 3, most: 4 },
  hunted: { least: 3, most: 4 },
  survival: { least: 2, most: 4 },
} as const;

export type MatchMode = keyof typeof MATCH_MODES;

export const isMatchMode = (value: unknown): value is MatchMode =>
  Object.keys(MATCH_MODES).some((mode) => mode === value);

/**
 * The games that start a match which the hub arranged, with the kinds that they have. A
 * game of the list that the store does not offer is not shown.
 */
const GAMES_BY_TOOL: Record<string, readonly MatchMode[]> = {
  ironhold: Object.keys(MATCH_MODES) as MatchMode[],
  salvo: ['duel'],
};

export type OpenMatchGame = { id: ToolCompatibilityId; title: string; modes: readonly MatchMode[] };

type StoreGames = Record<
  ToolCompatibilityId,
  { toolInfoAndVersions: { id: string; title: string } }
>;

export function openMatchGames(games: StoreGames): OpenMatchGame[] {
  return Object.entries(games).flatMap(([id, { toolInfoAndVersions }]) => {
    const modes = GAMES_BY_TOOL[toolInfoAndVersions.id];
    return modes ? [{ id, title: toolInfoAndVersions.title, modes }] : [];
  });
}
