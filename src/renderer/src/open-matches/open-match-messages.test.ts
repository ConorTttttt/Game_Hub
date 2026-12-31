import { describe, expect, it } from 'vitest';
import { parseOpenMatchMessage, parseRoster, rosterText } from './open-match-messages.js';
import { openMatchGames } from './modes.js';

const id = '0f'.repeat(16);
const key = (c: string) => `uhCAk${c.repeat(48)}`;
const parse = (message: object) => parseOpenMatchMessage(JSON.stringify(message));
const open = { type: 'match-open', id, game: 'g', mode: 'duel', version: '1', taken: 1 };

describe('open match messages', () => {
  it('reads an open match, with a name on one line', () => {
    expect(parse({ ...open, nickname: ' An\u202Ena\n', extra: 1 })).toEqual({
      ...open,
      nickname: 'Anna',
      approve: false,
      invited: false,
    });
  });

  it.each([
    { ...open, nickname: '' },
    { ...open, nickname: 'A', mode: 'toString' },
    { ...open, nickname: 'A', taken: 3 },
    { ...open, nickname: 'A', id: 'x' },
    { type: 'match-seat', id, invite: 'code' },
    { type: 'match-no', id, reason: 'because' },
    { type: 'match-lobby', id, names: ['A', 'B', 'C', 'D', 'E'] },
    { type: 'match-start', id, roster: '{}', names: [] },
    { type: 'status', id },
  ])('drops %j', (message) => expect(parse(message)).toBeUndefined());

  it('takes a roster only in its one spelling, without doubles', () => {
    const roster = { id, mode: 'duel' as const, version: '1', players: [key('a'), key('b')] };
    const text = rosterText(roster);
    expect(parseRoster(text)).toEqual(roster);
    expect(parseRoster(`${text} `)).toBeUndefined();
    expect(parseRoster(rosterText({ ...roster, players: [key('a'), key('a')] }))).toBeUndefined();
    expect(parseRoster(rosterText({ ...roster, mode: 'teams' }))).toBeUndefined();
  });

  it('offers only store games that can start such a match', () => {
    const game = (id: string) => ({ toolInfoAndVersions: { id, title: id } });
    expect(openMatchGames({ x: game('salvo'), y: game('chess') })).toEqual([
      { id: 'x', title: 'salvo', modes: ['duel'] },
    ]);
  });
});
