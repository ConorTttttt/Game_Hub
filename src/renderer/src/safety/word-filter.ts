/** Words that I do not want to read. Off unless I turn it on. */
export type WordFilter = { on: boolean; words: string[] };

export const NO_WORD_FILTER: WordFilter = { on: false, words: [] };

export type Mask = (text: string) => string;

export const MAX_FILTER_WORDS = 200;
const MAX_WORD_LENGTH = 60;

/** Without spaces between words, a word is also wanted in the middle of a text. */
const NO_SPACES = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Thai}]/u;
const WORD_CHARACTER = '[\\p{L}\\p{N}]';

/** One character as it is compared: without case, accents and invisible parts. */
function fold(character: string): string {
  return character
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f\p{Cf}]/gu, '')
    .normalize('NFC');
}

const foldAll = (text: string) => Array.from(text.normalize('NFC'), fold).join('');

function pattern(word: string): string {
  const anyEnding = word.endsWith('*');
  const literal = foldAll(anyEnding ? word.slice(0, -1) : word)
    .trim()
    .replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&')
    .replace(/\s+/g, '\\s+');
  const isWord = (character: string) =>
    /[\p{L}\p{N}]/u.test(character) && !NO_SPACES.test(character);
  const characters = Array.from(foldAll(word));
  const before = isWord(characters[0]) ? `(?<!${WORD_CHARACTER})` : '';
  const last = characters[characters.length - 1];
  const after = anyEnding ? `${WORD_CHARACTER}*` : isWord(last) ? `(?!${WORD_CHARACTER})` : '';
  return `${before}${literal}${after}`;
}

/** Puts dots in the place of each filtered word. Dots mean nothing in Markdown. */
export function wordMask({ on, words }: WordFilter): Mask {
  if (!on || words.length === 0) return (text) => text;
  // The first alternative that fits wins, so the longest goes first.
  const longestFirst = [...words].sort((a, b) => b.length - a.length);
  const filtered = new RegExp(longestFirst.map(pattern).join('|'), 'gu');
  return (text) => {
    const characters = Array.from(text);
    let folded = '';
    /** For each position in the folded text, the character that it comes from. */
    const origin: number[] = [];
    characters.forEach((character, index) => {
      const part = fold(character);
      folded += part;
      for (let i = 0; i < part.length; i++) origin.push(index);
    });
    for (const { 0: match, index } of folded.matchAll(filtered)) {
      if (!match) continue;
      const last = origin[index + match.length - 1];
      for (let i = origin[index]; i <= last; i++) characters[i] = '•';
    }
    return characters.join('');
  };
}

/** Reads what I typed: one word or phrase per line or comma. */
export function parseWords(text: string): string[] {
  const words = new Map<string, string>();
  for (const part of text.split(/[\n,]/)) {
    const word = part.trim().replace(/\s+/g, ' ').slice(0, MAX_WORD_LENGTH);
    const key = foldAll(word);
    if (key.replace(/[*\s]/g, '') && !words.has(key)) words.set(key, word);
  }
  return [...words.values()].slice(0, MAX_FILTER_WORDS);
}
