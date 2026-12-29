import { describe, expect, it } from 'vitest';
import {
  advertExpiry,
  rankGames,
  sortFriends,
  sortPlayers,
  stillOnline,
  visibleAdverts,
  type LobbyAdvert,
  type OnlinePlayer,
} from './lobby-view.js';

const NOW = 1_000_000_000;
const player = (nickname: string, over: Partial<OnlinePlayer> = {}): OnlinePlayer => ({
  agent: nickname,
  nickname,
  games: [],
  away: false,
  text: '',
  playing: undefined,
  lastSeen: NOW,
  ...over,
});
const advert = (hash: string, over: Partial<LobbyAdvert> = {}): LobbyAdvert => ({
  hash,
  author: hash,
  nickname: hash,
  game: 'salvo',
  note: '',
  players: 1,
  postedAt: NOW,
  startsAt: undefined,
  expiresAt: NOW + 1000,
  ...over,
});

describe('rankGames', () => {
  it('puts the game with company above the one without', () => {
    const players = [
      player('a', { games: ['imposter', 'salvo'], playing: 'salvo' }),
      player('b', { games: ['imposter'] }),
    ];
    const ranked = rankGames(['salvo', 'imposter'], players, []);
    expect(ranked.map((g) => g.game)).toEqual(['imposter', 'salvo']);
    expect(ranked[0]).toMatchObject({ free: 1, playing: 0 });
    expect(ranked[1]).toMatchObject({ free: 0, playing: 1 });
  });

  it('counts adverts as company and otherwise keeps the order of the store', () => {
    expect(rankGames(['x', 'y', 'salvo'], [], [advert('1')]).map((g) => g.game)).toEqual([
      'salvo',
      'x',
      'y',
    ]);
  });
});

describe('visibleAdverts', () => {
  const opts = { now: NOW, knownGames: new Set(['salvo']), blocked: ['rude'] };
  const shown = (adverts: LobbyAdvert[]) => visibleAdverts(adverts, opts).map((a) => a.hash);

  it('hides expired adverts, unknown games and blocked players', () => {
    expect(
      shown([
        advert('ok'),
        advert('old', { expiresAt: NOW }),
        advert('other', { game: 'unknown' }),
        advert('bad', { author: 'rude' }),
      ]),
    ).toEqual(['ok']);
  });

  it('shows games for now before planned games, and three per player at most', () => {
    expect(shown([advert('later', { startsAt: NOW + 5 }), advert('now')])).toEqual([
      'now',
      'later',
    ]);
    const many = [1, 2, 3, 4].map((n) => advert(`${n}`, { author: 'same', postedAt: NOW + n }));
    expect(shown(many)).toEqual(['4', '3', '2']);
  });
});

describe('players', () => {
  it('disappear when their reports stop', () => {
    const gone = player('gone', { lastSeen: NOW - 60_000 });
    expect(stillOnline([player('here'), gone], NOW).map((p) => p.agent)).toEqual(['here']);
  });

  it('are listed with free players first', () => {
    expect(
      sortPlayers([player('Zoe'), player('Al', { playing: 'salvo' }), player('bo')]).map(
        (p) => p.nickname,
      ),
    ).toEqual(['bo', 'Zoe', 'Al']);
  });
});

describe('advertExpiry', () => {
  it('is an hour after the start', () => {
    const hour = 3_600_000;
    expect(advertExpiry(undefined, NOW)).toBe(NOW + hour);
    expect(advertExpiry(NOW + 10, NOW)).toBe(NOW + 10 + hour);
    expect(advertExpiry(NOW - 10, NOW)).toBe(NOW + hour);
  });
});

describe('a player who is away', () => {
  it('comes after the others and does not count as company', () => {
    const away = player('Ann', { away: true, games: ['salvo'] });
    const busy = player('Bob', { playing: 'salvo' });
    expect(sortPlayers([away, busy]).map((p) => p.nickname)).toEqual(['Bob', 'Ann']);
    expect(rankGames(['salvo'], [away], [])).toMatchObject([{ free: 0 }]);
  });
});

describe('sortFriends', () => {
  it('puts friends who can play at the top, and hides whether one who has not agreed is here', () => {
    const friend = (nickname: string, state: 'asked' | 'friends' = 'friends') => ({
      agent: nickname,
      nickname,
      state,
    });
    const online = [player('Zoe'), player('Ann', { playing: 'salvo' }), player('Kim')];
    const friends = [friend('Bob'), friend('Ann'), friend('Kim', 'asked'), friend('Zoe')];
    expect(
      sortFriends(friends, online).map((f) => [f.friend.nickname, f.player?.nickname]),
    ).toEqual([
      ['Zoe', 'Zoe'],
      ['Ann', 'Ann'],
      ['Bob', undefined],
      ['Kim', undefined],
    ]);
  });
});
