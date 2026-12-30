import { get } from '@holochain-open-dev/stores';
import { describe, expect, it, vi } from 'vitest';
import { MatchStore, type MatchReport, type SavedMatches } from './match-store.js';

const GAME = 'salvo';
const GROUP = 'party';

/** Players whose messages reach each other at once, unless they are offline. */
function party() {
  const stores = new Map<string, MatchStore>();
  const offline = new Set<string>();
  const join = (me: string, disk: { saved?: SavedMatches } = {}) => {
    const onUnlocked = vi.fn();
    const store: MatchStore = new MatchStore({
      load: async () => disk.saved,
      save: async (saved) => void (disk.saved = structuredClone(saved)),
      publicKey: async () => `key-${me}`,
      sign: async (text) => `key-${me}:${text.length}`,
      verify: async ({ text, signature }, key) => signature === `${key}:${text.length}`,
      send: async (group, to, content) => {
        if (offline.has(me)) return;
        for (const agent of to) {
          if (!offline.has(agent)) void stores.get(agent)?.receive(group, agent, me, content);
        }
      },
      online: async () => [...stores.keys()].filter((a) => a !== me && !offline.has(a)),
      onUnlocked,
    });
    stores.set(me, store);
    return { store, onUnlocked, disk };
  };
  return { join, offline };
}

const result = (me: string, winner: string, change: Partial<MatchReport> = {}): MatchReport => ({
  game: GAME,
  title: 'Salvo',
  group: GROUP,
  me,
  match: 'match-1',
  players: ['freya', 'rowan'].map((agent) => ({ agent, place: agent === winner ? 1 : 2 })),
  names: { freya: 'Freya', rowan: 'Rowan' },
  startedAt: 1000,
  ...change,
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
const first = (store: MatchStore) => get(store.state).matches[0];

describe('the match history', () => {
  it('confirms a match once both games report the same result', async () => {
    const { join } = party();
    const rowan = join('rowan');
    const freya = join('freya');
    await rowan.store.report(result('rowan', 'rowan'));
    await settle();
    expect(first(rowan.store)).toMatchObject({ status: 'waiting', outcome: 'won' });
    // Freya has a statement about a match that her own game does not know yet.
    expect(get(freya.store.state).matches).toEqual([]);

    await freya.store.report(result('freya', 'rowan'));
    await settle();
    expect(first(rowan.store)).toMatchObject({ status: 'confirmed', outcome: 'won' });
    expect(first(freya.store)).toMatchObject({ status: 'confirmed', outcome: 'lost' });
    expect(get(rowan.store.state).ratings.byGame.get(GAME)!.rating).toBe(1020);
    expect(get(freya.store.state).ratings.byGame.get(GAME)!.rating).toBe(980);
    expect(rowan.onUnlocked.mock.calls.map(([a]) => a.id)).toEqual(['first-match', 'first-win']);
  });

  it('does not count a match whose result is disputed', async () => {
    const { join } = party();
    const rowan = join('rowan');
    const freya = join('freya');
    await rowan.store.report(result('rowan', 'rowan'));
    await freya.store.report(result('freya', 'freya'));
    await settle();
    expect(first(rowan.store).status).toBe('disputed');
    expect(first(freya.store).status).toBe('disputed');
    expect(get(rowan.store.state).ratings.byGame.size).toBe(0);
  });

  it('settles a dispute when a game corrects its result', async () => {
    const { join } = party();
    const rowan = join('rowan');
    const freya = join('freya');
    await rowan.store.report(result('rowan', 'rowan'));
    await freya.store.report(result('freya', 'freya'));
    await freya.store.report(result('freya', 'rowan'));
    await settle();
    expect(first(rowan.store).status).toBe('confirmed');
    expect(first(freya.store).status).toBe('confirmed');
  });

  it('does not let a player take back a result that both agreed on', async () => {
    const { join } = party();
    const rowan = join('rowan');
    const freya = join('freya');
    await rowan.store.report(result('rowan', 'rowan'));
    await freya.store.report(result('freya', 'rowan'));
    await settle();
    await freya.store.report(result('freya', 'freya'));
    await settle();
    expect(first(rowan.store).status).toBe('confirmed');
  });

  it('asks again when a player was away, also after a restart', async () => {
    const { join, offline } = party();
    const rowan = join('rowan');
    const freya = join('freya');
    const recent = { startedAt: Date.now() };
    offline.add('freya');
    await rowan.store.report(result('rowan', 'rowan', recent));
    await freya.store.report(result('freya', 'rowan', recent));
    offline.delete('freya');
    const restarted = join('rowan', rowan.disk);
    await restarted.store.askAgain();
    await settle();
    expect(first(restarted.store).status).toBe('confirmed');
    expect(first(freya.store).status).toBe('confirmed');
  });

  it('ignores statements that are forged or about others', async () => {
    const { join } = party();
    const { store, disk } = join('rowan');
    await store.report(result('rowan', 'rowan'));
    const text = (agent: string, players: string[]) =>
      JSON.stringify({
        v: 1,
        game: GAME,
        match: 'match-1',
        agent,
        key: 'k',
        players: players.map((p) => ({ agent: p, place: p === 'rowan' ? 1 : 2 })),
        rating: 1000,
        at: 1,
      });
    const send = (from: string, t: string, signature = `k:${t.length}`) =>
      store.receive(
        GROUP,
        'rowan',
        from,
        JSON.stringify({ statement: { text: t, signature }, ask: false }),
      );
    await send('freya', text('freya', ['freya', 'rowan']), 'wrong');
    await send('mallory', text('freya', ['freya', 'rowan']));
    await send('mallory', text('mallory', ['freya', 'mallory']));
    await store.receive(GROUP, 'rowan', 'freya', 'not json');
    expect(first(store).status).toBe('waiting');
    expect(disk.saved!.early).toEqual([]);
  });

  it('keeps only so many statements about matches that my game never reported', async () => {
    const { join } = party();
    const { disk } = join('rowan');
    const freya = join('freya');
    for (let i = 0; i < 30; i++) {
      await freya.store.report(result('freya', 'freya', { match: `m${i}` }));
    }
    await settle();
    expect(disk.saved!.early).toHaveLength(20);
    expect(disk.saved!.early.at(-1)!.id).toContain('m29');
  });

  it('refuses a result that I am not in, and one with impossible places', async () => {
    const { store } = party().join('mallory');
    await expect(store.report(result('mallory', 'rowan'))).rejects.toThrow();
    const players = [
      { agent: 'mallory', place: 0 },
      { agent: 'rowan', place: 1 },
    ];
    await expect(store.report(result('mallory', 'rowan', { players }))).rejects.toThrow();
  });

  it('changes nothing when a result cannot be saved', async () => {
    const store = new MatchStore({
      load: async () => undefined,
      save: async () => Promise.reject(new Error('disk full')),
      publicKey: async () => 'k',
      sign: async () => 's',
      verify: async () => true,
      send: async () => {},
      online: async () => [],
      onUnlocked: () => {},
    });
    await expect(store.report(result('rowan', 'rowan'))).rejects.toThrow('disk full');
    expect(get(store.state).matches).toEqual([]);
  });
});
