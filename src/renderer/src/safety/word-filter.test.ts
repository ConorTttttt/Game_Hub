import { describe, expect, it } from 'vitest';
import { MAX_FILTER_WORDS, parseWords, wordMask } from './word-filter.js';

const mask = (words: string[], text: string) => wordMask({ on: true, words })(text);

describe('wordMask', () => {
  it('changes nothing while it is off or has no words', () => {
    expect(wordMask({ on: false, words: ['darn'] })('darn it')).toBe('darn it');
    expect(mask([], 'darn it')).toBe('darn it');
  });

  it('covers whole words only, in any case and with any accents', () => {
    expect(mask(['darn'], 'Darn it, DÁRN! darning')).toBe('•••• it, ••••! darning');
    expect(mask(['café'], 'cafe')).toBe('••••');
  });

  it('covers phrases across any spacing', () => {
    expect(mask(['go away'], 'please go   away now')).toBe('please ••••••••• now');
  });

  it('covers every ending of a word with a star', () => {
    expect(mask(['darn*'], 'darn darning undarned')).toBe('•••• ••••••• undarned');
  });

  it('finds a word that hides invisible characters', () => {
    expect(mask(['darn'], 'da\u200brn it')).toBe('••••• it');
    expect(mask(['darn'], 'da\u0301rn it')).toBe('••••• it');
  });

  it('finds words in scripts that do not put spaces between them', () => {
    expect(mask(['ばか'], 'あなたはばかです')).toBe('あなたは••です');
  });

  it('takes words literally, and prefers the longer one', () => {
    expect(mask(['a.c', 'c++'], 'abc a.c c++')).toBe('abc ••• •••');
    expect(mask(['no-good'], 'a no-good day')).toBe('a ••••••• day');
    expect(mask(['go', 'go away'], 'go away')).toBe('•••••••');
  });

  it('leaves other characters in place', () => {
    expect(mask(['darn'], '😀 İstanbul darn 😀')).toBe('😀 İstanbul •••• 😀');
  });
});

describe('parseWords', () => {
  it('reads one word or phrase per line or comma, once each', () => {
    expect(parseWords(' darn, go  away\n\nDarn\n*\nheck*')).toEqual(['darn', 'go away', 'heck*']);
  });

  it('keeps a limited number', () => {
    const many = Array.from({ length: MAX_FILTER_WORDS + 5 }, (_, i) => `w${i}`).join(',');
    expect(parseWords(many)).toHaveLength(MAX_FILTER_WORDS);
  });
});
