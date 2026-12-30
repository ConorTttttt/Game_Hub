import { describe, expect, it } from 'vitest';
import { achievements, type AchievementId } from './achievements.js';
import type { Outcome, PlayedMatch } from './played-match.js';
import { rate } from './ratings.js';

let next = 0;
function match(outcome: Outcome, change: Partial<PlayedMatch> = {}, rating = 1000): PlayedMatch {
  const [myPlace, place] = { won: [1, 2], drew: [1, 1], lost: [2, 1] }[outcome];
  next += 1;
  const opponents = [{ agent: 'freya', name: 'Freya', place, rating }];
  const base = { id: `m${next}`, game: 'salvo', title: 'Salvo', at: next } as const;
  return { ...base, status: 'confirmed', outcome, myPlace, opponents, ...change };
}
const ratingAfter = (...matches: PlayedMatch[]) => rate(matches).byGame.get('salvo')!.rating;

describe('ratings', () => {
  it('move by the same amount up or down between equals, and not for a draw', () => {
    expect(ratingAfter(match('won'))).toBe(1020);
    expect(ratingAfter(match('lost'))).toBe(980);
    expect(ratingAfter(match('drew'))).toBe(1000);
  });

  it('rise more for beating a stronger player', () => {
    const gain = (rating: number) => ratingAfter(match('won', {}, rating)) - 1000;
    expect(gain(1400)).toBeGreaterThan(gain(1000));
    expect(gain(600)).toBeLessThan(gain(1000));
  });

  it('are separate for each game', () => {
    const { byGame } = rate([match('won'), match('lost', { game: 'pong', title: 'Pong' })]);
    expect(byGame.get('salvo')).toMatchObject({ rating: 1020, won: 1, lost: 0 });
    expect(byGame.get('pong')).toMatchObject({ rating: 980, won: 0, lost: 1 });
  });

  it('never fall below the lowest one', () => {
    const losses = Array.from({ length: 2000 }, () => match('lost', {}, 100));
    expect(ratingAfter(...losses)).toBeGreaterThanOrEqual(100);
  });

  it('count a match of three as the average against the other two', () => {
    const opponents = [1, 3].map((place) => ({
      agent: `p${place}`,
      name: undefined,
      place,
      rating: 1000,
    }));
    expect(ratingAfter(match('lost', { myPlace: 2, opponents }))).toBe(1000);
  });
});

describe('achievements', () => {
  const unlocked = (matches: PlayedMatch[]): AchievementId[] =>
    achievements(matches, rate(matches))
      .filter((a) => a.unlockedAt !== undefined)
      .map((a) => a.id);

  it('start locked', () => expect(unlocked([])).toEqual([]));

  it('need wins in a row for a streak', () => {
    const broken = [match('won'), match('won'), match('lost'), match('won')];
    expect(unlocked(broken)).not.toContain('three-in-a-row');
    expect(unlocked([match('won'), match('won'), match('won')])).toContain('three-in-a-row');
  });

  it('remember the match that unlocked them and how far the others are', () => {
    const matches = [match('lost'), match('won'), match('won')];
    const all = achievements(matches, rate(matches));
    expect(all.find((a) => a.id === 'first-win')!.unlockedAt).toBe(matches[1].at);
    expect(all.find((a) => a.id === 'ten-matches')).toMatchObject({ progress: 3, goal: 10 });
  });

  it('know a win against a much stronger player', () => {
    expect(unlocked([match('won', {}, 1099)])).not.toContain('giant-killer');
    expect(unlocked([match('lost', {}, 1500)])).not.toContain('giant-killer');
    expect(unlocked([match('won', {}, 1100)])).toContain('giant-killer');
  });

  it('count opponents and games once each', () => {
    const against = (agent: string) =>
      match('lost', { opponents: [{ agent, name: undefined, place: 1, rating: 1000 }] });
    expect(unlocked(['a', 'b', 'c', 'd', 'd'].map(against))).not.toContain('five-opponents');
    expect(unlocked(['a', 'b', 'c', 'd', 'e'].map(against))).toContain('five-opponents');
    expect(unlocked([match('won'), match('won', { game: 'pong' })])).toContain('two-games');
    expect(unlocked(Array.from({ length: 10 }, () => match('drew')))).toContain('rivals');
  });
});
