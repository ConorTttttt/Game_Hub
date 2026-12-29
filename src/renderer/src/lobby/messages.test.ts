import { describe, expect, it } from 'vitest';
import { cleanNickname, parseLobbyMessage, parsePartyFriendAsk } from './messages.js';

const parse = (value: unknown) => parseLobbyMessage(JSON.stringify(value));

describe('parseLobbyMessage', () => {
  it('reads a status and leaves out games that are not ids', () => {
    expect(
      parse({ type: 'status', nickname: 'Rowan', games: ['a', 1, ''], playing: 'a', ask: true }),
    ).toEqual({
      type: 'status',
      nickname: 'Rowan',
      games: ['a'],
      away: false,
      text: '',
      playing: 'a',
      ask: true,
    });
    const text = `  back\n at \u202E8 ${'x'.repeat(100)}`;
    expect(parse({ type: 'status', nickname: 'Rowan', games: [], text })).toMatchObject({
      text: `back at 8 ${'x'.repeat(70)}`,
    });
  });

  it('reads an accept only with a complete invite', () => {
    const invite = { networkSeed: 'seed', progenitor: null };
    expect(parse({ type: 'accept', advert: 'x', invite })).toEqual({
      type: 'accept',
      advert: 'x',
      invite,
    });
    expect(parse({ type: 'accept', advert: 'x', invite: { networkSeed: '' } })).toBeUndefined();
    expect(parse({ type: 'accept', advert: 'x' })).toBeUndefined();
  });

  it('drops junk', () => {
    expect(parseLobbyMessage('{')).toBeUndefined();
    for (const junk of [null, 1, [], {}, { type: 'x' }, { type: 'status', nickname: '' }]) {
      expect(parse(junk)).toBeUndefined();
    }
  });
});

describe('cleanNickname', () => {
  it('makes one short line without control or direction characters', () => {
    expect(cleanNickname('  Ro\u202Ewan\n  the   bold ')).toBe('Rowan the bold');
    expect(cleanNickname('x'.repeat(100))).toHaveLength(40);
    expect(cleanNickname('\u200B \n')).toBeUndefined();
  });
});

describe('friend messages', () => {
  it('reads a friend message and an invitation', () => {
    expect(parse({ type: 'friend', nickname: 'Rowan', sure: 1, code: 7 })).toEqual({
      type: 'friend',
      nickname: 'Rowan',
      sure: false,
      code: undefined,
    });
    expect(parse({ type: 'friend', sure: true })).toBeUndefined();
    expect(parse({ type: 'invite', advert: 'x', game: 'a' })).toEqual({
      type: 'invite',
      advert: 'x',
      game: 'a',
    });
    expect(parse({ type: 'invite', advert: 'x' })).toBeUndefined();
  });

  it('reads a party request only with a possible key', () => {
    const ask = { lobbyKey: `uhCAk${'a'.repeat(48)}`, nickname: 'Rowan', code: 'c' };
    expect(parsePartyFriendAsk(JSON.stringify(ask))).toEqual(ask);
    for (const lobbyKey of ['', 'uhCAk', `uhC0k${'a'.repeat(48)}`, undefined]) {
      expect(parsePartyFriendAsk(JSON.stringify({ ...ask, lobbyKey }))).toBeUndefined();
    }
    expect(parsePartyFriendAsk('{')).toBeUndefined();
  });
});
