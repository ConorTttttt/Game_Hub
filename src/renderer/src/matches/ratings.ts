import type { ToolCompatibilityId } from '@theweave/moss-types';
import type { PlayedMatch } from './played-match.js';

export const START_RATING = 1000;
const LOWEST_RATING = 100;
/** After this many matches a rating says something about the player. */
export const SETTLED_AFTER = 5;
/** Ratings move faster at first, to get to the right level sooner. */
const FAST_MATCHES = 10;
const FAST_STEP = 40;
const STEP = 20;

export type GameRating = {
  game: ToolCompatibilityId;
  title: string;
  rating: number;
  won: number;
  drew: number;
  lost: number;
};

export type Ratings = {
  byGame: Map<ToolCompatibilityId, GameRating>;
  /** By match: my rating before it, and how much the match changed it. */
  changes: Map<string, { before: number; change: number }>;
};

export const matchesPlayed = ({ won, drew, lost }: GameRating) => won + drew + lost;

/** The share of the points that a player is expected to get (Elo). */
const expectedScore = (mine: number, theirs: number) => 1 / (1 + 10 ** ((theirs - mine) / 400));

/** A match of several players counts as the average of one match against each of them. */
function eloChange(match: PlayedMatch, mine: number, step: number): number {
  const total = match.opponents.reduce((sum, { place, rating }) => {
    const score = place > match.myPlace ? 1 : place === match.myPlace ? 0.5 : 0;
    return sum + score - expectedScore(mine, rating ?? START_RATING);
  }, 0);
  return (step * total) / match.opponents.length;
}

/** My rating in each game. `matches` are confirmed ones, oldest first. */
export function rate(matches: PlayedMatch[]): Ratings {
  const byGame: Ratings['byGame'] = new Map();
  const changes: Ratings['changes'] = new Map();
  for (const match of matches) {
    const { game, title, outcome } = match;
    const last = byGame.get(game) ?? { game, rating: START_RATING, won: 0, drew: 0, lost: 0 };
    const step = matchesPlayed(last as GameRating) < FAST_MATCHES ? FAST_STEP : STEP;
    const rating = Math.max(LOWEST_RATING, last.rating + eloChange(match, last.rating, step));
    byGame.set(game, { ...last, title, rating, [outcome]: last[outcome] + 1 });
    changes.set(match.id, { before: last.rating, change: rating - last.rating });
  }
  return { byGame, changes };
}
