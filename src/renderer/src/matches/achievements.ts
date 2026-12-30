import type { PlayedMatch } from './played-match.js';
import type { Ratings } from './ratings.js';

export type AchievementId =
  | 'first-match'
  | 'first-win'
  | 'ten-matches'
  | 'hundred-matches'
  | 'three-in-a-row'
  | 'two-games'
  | 'five-opponents'
  | 'rivals'
  | 'giant-killer';

export type Achievement = {
  id: AchievementId;
  goal: number;
  /** How far I got, at most the goal. */
  progress: number;
  /** When I played the match that reached the goal. */
  unlockedAt: number | undefined;
};

/** How much higher the rating of an opponent has to be for "giant-killer". */
export const GIANT_BY = 100;

/** Takes in one match after the other and returns the count so far. */
type Counter = (match: PlayedMatch, ratings: Ratings) => number;

function countIf(condition: (match: PlayedMatch, ratings: Ratings) => boolean): Counter {
  let count = 0;
  return (match, ratings) => (count += condition(match, ratings) ? 1 : 0);
}

function countDistinct(values: (match: PlayedMatch) => string[]): Counter {
  const seen = new Set<string>();
  return (match) => {
    values(match).forEach((value) => seen.add(value));
    return seen.size;
  };
}

function winsInARow(): Counter {
  let count = 0;
  return ({ outcome }) => (count = outcome === 'won' ? count + 1 : 0);
}

function mostAgainstOne(): Counter {
  const met = new Map<string, number>();
  return ({ opponents }) => {
    for (const { agent } of opponents) met.set(agent, (met.get(agent) ?? 0) + 1);
    return Math.max(...met.values());
  };
}

function beatAGiant(match: PlayedMatch, { changes }: Ratings): boolean {
  const mine = changes.get(match.id)!.before;
  return match.opponents.some(
    ({ place, rating }) => place > match.myPlace && (rating ?? 0) >= mine + GIANT_BY,
  );
}

/** They count for all games alike, so that no game can hand them out by itself. */
const RULES: { id: AchievementId; goal: number; counter: () => Counter }[] = [
  { id: 'first-match', goal: 1, counter: () => countIf(() => true) },
  { id: 'first-win', goal: 1, counter: () => countIf((m) => m.outcome === 'won') },
  { id: 'three-in-a-row', goal: 3, counter: winsInARow },
  { id: 'two-games', goal: 2, counter: () => countDistinct((m) => [m.game]) },
  {
    id: 'five-opponents',
    goal: 5,
    counter: () => countDistinct((m) => m.opponents.map((o) => o.agent)),
  },
  { id: 'rivals', goal: 10, counter: mostAgainstOne },
  { id: 'giant-killer', goal: 1, counter: () => countIf(beatAGiant) },
  { id: 'ten-matches', goal: 10, counter: () => countIf(() => true) },
  { id: 'hundred-matches', goal: 100, counter: () => countIf(() => true) },
];

/** `matches` are confirmed ones, oldest first, and `ratings` is what `rate` made of them. */
export function achievements(matches: PlayedMatch[], ratings: Ratings): Achievement[] {
  return RULES.map(({ id, goal, counter }) => {
    const count = counter();
    let progress = 0;
    for (const match of matches) {
      progress = Math.max(progress, count(match, ratings));
      if (progress >= goal) return { id, goal, progress: goal, unlockedAt: match.at };
    }
    return { id, goal, progress, unlockedAt: undefined };
  });
}
