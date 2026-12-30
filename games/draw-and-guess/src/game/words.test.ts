import { expect, test } from 'vitest';
import { hintCount, judge, maskWord, normalise, pickWords, WORDS } from './words';

test('every word can be typed and shown, and none is there twice', () => {
  expect(new Set(WORDS.map(normalise)).size).toBe(WORDS.length);
  for (const word of WORDS) expect(word).toMatch(/^[a-z]+( [a-z]+)*$/);
});

test.each([
  ['Cat', 'cat', 'right'],
  [' a  cat! ', 'cat', 'right'],
  ['cats', 'cat', 'right'],
  ['icecream', 'ice cream', 'right'],
  ['ice-cream', 'ice cream', 'right'],
  ['bat', 'cat', 'wrong'],
  ['girafe', 'giraffe', 'close'],
  ['girfafe', 'giraffe', 'close'],
  ['elephant', 'giraffe', 'wrong'],
  ['', 'cat', 'wrong'],
  ['!!!', 'giraffe', 'wrong'],
])('guess %j for %j is %s', (guess, word, verdict) => expect(judge(guess, word)).toBe(verdict));

test('picks different words that were not used yet', () => {
  const used = new Set(WORDS.slice(5));
  const picked = pickWords(3, used, Math.random);
  expect(new Set(picked).size).toBe(3);
  for (const word of picked) expect(used.has(word)).toBe(false);
  expect(pickWords(3, new Set(WORDS), Math.random)).toHaveLength(3);
});

test('hides letters but not spaces, and gives long words more hints', () => {
  expect(maskWord('ice cream', new Set([4]))).toBe('___ c____');
  expect([0, 0.5, 0.75].map((gone) => hintCount('cat', gone))).toEqual([0, 0, 0]);
  expect([0, 0.5, 0.75].map((gone) => hintCount('frog', gone))).toEqual([0, 1, 1]);
  expect([0, 0.5, 0.75].map((gone) => hintCount('giraffe', gone))).toEqual([0, 1, 2]);
});
