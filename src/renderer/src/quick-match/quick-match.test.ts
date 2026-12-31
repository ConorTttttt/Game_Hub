import type { AgentPubKeyB64 } from '@holochain/client';
import { get } from '@holochain-open-dev/stores';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QuickMatch, type JoinedParty, type QuickMatchDeps } from './quick-match.js';

const gameKey = (name: string) => `uhCAk${name[0].repeat(48)}`;

/** The lobby in memory. Each player hears of all the others, unless told otherwise. */
class FakeLobby {
  readonly players = new Map<string, QuickMatch>();
  readonly deaf = new Set<string>();
  /** The parties, by network seed, with who is in them. */
  readonly parties = new Map<string, string[]>();

  player(name: string, over: Partial<QuickMatchDeps> = {}) {
    const blocked: string[] = [];
    const party = (seed: string): JoinedParty => {
      this.parties.set(seed, [...(this.parties.get(seed) ?? []), name]);
      const bytes = new TextEncoder().encode(seed);
      return { party: { groupDnaHash: bytes, appletHash: bytes }, key: gameKey(name) };
    };
    const deps: QuickMatchDeps = {
      myKey: () => name,
      nickname: () => name.toUpperCase(),
      blocked: () => blocked,
      audience: async () =>
        [...this.players.keys()].filter((p) => p !== name && !blocked.includes(p)),
      send: async (content, to) => {
        for (const agent of to) {
          if (!this.deaf.has(agent)) this.players.get(agent)?.receive(name, content);
        }
      },
      hostParty: vi.fn(async () => {
        const seed = `party-${this.parties.size}-of-${name}`;
        return { ...party(seed), invite: { networkSeed: seed, progenitor: null } };
      }),
      joinParty: vi.fn(async (invite) => party(invite.networkSeed)),
      openParty: vi.fn(),
      leaveParty: vi.fn(),
      onOpponent: vi.fn(),
      interested: () => true,
      onSeeker: vi.fn(),
      ...over,
    };
    const quick = new QuickMatch(deps);
    this.players.set(name, quick);
    const state = () => get(quick.state);
    /** What the game in my party is told. */
    const game = (finished = 0) => {
      const appletHash = state().pairing?.party?.appletHash;
      return appletHash && quick.forGame(appletHash, finished);
    };
    return { quick, deps, state, game, blocked };
  }
}

describe('QuickMatch', () => {
  let lobby: FakeLobby;
  beforeEach(() => {
    vi.useFakeTimers();
    lobby = new FakeLobby();
  });
  afterEach(() => vi.useRealTimers());
  const settle = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

  async function match() {
    const rowan = lobby.player('rowan');
    const freya = lobby.player('freya');
    await rowan.quick.search('salvo');
    await settle(1000);
    await freya.quick.search('salvo');
    await settle(5000);
    return { rowan, freya };
  }

  it('brings two players who want the same game into one party', async () => {
    const { rowan, freya } = await match();
    expect([...lobby.parties.values()]).toEqual([['rowan', 'freya']]);
    expect(rowan.deps.openParty).toHaveBeenCalledOnce();
    expect(freya.deps.openParty).toHaveBeenCalledOnce();
    expect(rowan.state()).toMatchObject({
      searching: undefined,
      pairing: { round: 1, opponent: { agent: 'freya', nickname: 'FREYA' } },
    });
    // Exactly one of the two starts, and each knows whom to play.
    expect(rowan.game()).toEqual({ round: 1, first: true, opponent: gameKey('freya') });
    expect(freya.game()).toEqual({ round: 1, first: false, opponent: gameKey('rowan') });
  });

  it('pairs two who press at the same moment, once', async () => {
    const rowan = lobby.player('rowan');
    const freya = lobby.player('freya');
    await Promise.all([rowan.quick.search('salvo'), freya.quick.search('salvo')]);
    await settle(5000);
    expect([...lobby.parties.values()]).toEqual([['freya', 'rowan']]);
  });

  it('makes pairs of four players, and a fifth keeps waiting', async () => {
    const names = ['ann', 'bob', 'cat', 'dan', 'eve'];
    const players = names.map((name) => lobby.player(name));
    await Promise.all(players.map((p) => p.quick.search('salvo')));
    await settle(60_000);
    const parties = [...lobby.parties.values()];
    expect(parties).toHaveLength(2);
    expect(new Set(parties.flat()).size).toBe(4);
    expect(players.filter((p) => p.state().searching)).toHaveLength(1);
  });

  it('does not pair players of different games, or blocked ones', async () => {
    const rowan = lobby.player('rowan');
    const freya = lobby.player('freya');
    const mallory = lobby.player('mallory');
    rowan.blocked.push('mallory');
    await rowan.quick.search('salvo');
    await freya.quick.search('pong');
    await mallory.quick.search('salvo');
    await settle(60_000);
    expect(lobby.parties.size).toBe(0);
    expect(rowan.state().searching).toBeDefined();
  });

  it('keeps the place in the queue when the opponent cancels, and takes the next one', async () => {
    const rowan = lobby.player('rowan', { hostParty: () => new Promise(() => {}) });
    const freya = lobby.player('freya');
    await rowan.quick.search('salvo');
    await settle(1000);
    await freya.quick.search('salvo');
    await settle();
    expect(rowan.state().pairing?.opponent.agent).toBe('freya');
    await freya.quick.cancelSearch();
    await settle();
    expect(rowan.state()).toMatchObject({ pairing: undefined, problem: 'opponent-gone' });
    expect(rowan.state().searching).toBeDefined();
    lobby.player('zoe');
    await lobby.players.get('zoe')!.search('salvo');
    await settle(5000);
    expect(rowan.state().pairing?.opponent.agent).toBe('zoe');
  });

  it('goes on when an opponent stops answering before the match', async () => {
    const rowan = lobby.player('rowan');
    const freya = lobby.player('freya', { joinParty: () => new Promise(() => {}) });
    await rowan.quick.search('salvo');
    await settle(1000);
    await freya.quick.search('salvo');
    await settle(5000);
    expect(rowan.state().pairing).toBeDefined();
    lobby.players.delete('freya');
    freya.quick.lobbyClosed();
    await settle(100_000);
    expect(rowan.state()).toMatchObject({ pairing: undefined, problem: 'opponent-gone' });
    expect(rowan.deps.leaveParty).toHaveBeenCalledOnce();
  });

  it('survives lost messages while the party is set up', async () => {
    const rowan = lobby.player('rowan');
    const freya = lobby.player('freya');
    await rowan.quick.search('salvo');
    await settle(1000);
    await freya.quick.search('salvo');
    lobby.deaf.add('freya');
    await settle(20_000);
    lobby.deaf.delete('freya');
    lobby.deaf.add('rowan');
    await settle(10_000);
    lobby.deaf.delete('rowan');
    await settle(60_000);
    expect(rowan.game()).toMatchObject({ round: 1, first: true });
    expect(freya.game()).toMatchObject({ round: 1, first: false });
  });

  it('tells both when the party cannot be set up, and both look on', async () => {
    const rowan = lobby.player('rowan', { hostParty: () => Promise.reject(new Error('full')) });
    const freya = lobby.player('freya');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await rowan.quick.search('salvo');
    await settle(1000);
    await freya.quick.search('salvo');
    await settle(1000);
    expect(rowan.state()).toMatchObject({ pairing: undefined, problem: 'setup-failed' });
    expect(freya.state()).toMatchObject({ pairing: undefined, problem: 'opponent-gone' });
    // They would only fail with each other again, so they do not try at once.
    await settle(20_000);
    expect(rowan.state().pairing).toBeUndefined();
  });

  it('plays a rematch only when both want it, and swaps who starts', async () => {
    const { rowan, freya } = await match();
    await rowan.quick.rematch();
    await settle();
    expect(rowan.game()).toMatchObject({ round: 1 });
    rowan.game(1);
    freya.game(1);
    await freya.quick.rematch();
    await settle();
    expect(rowan.state().pairing).toMatchObject({ round: 1, theirRound: 2 });
    await rowan.quick.rematch();
    await settle();
    expect(rowan.game(1)).toMatchObject({ round: 2, first: false });
    expect(freya.game(1)).toMatchObject({ round: 2, first: true });
  });

  it('shows that the opponent left, and removes my party when I leave too', async () => {
    const { rowan, freya } = await match();
    await freya.quick.leave();
    await settle();
    expect(freya.deps.leaveParty).toHaveBeenCalledOnce();
    expect(rowan.state().pairing).toMatchObject({ gone: 'left' });
    expect(rowan.deps.leaveParty).not.toHaveBeenCalled();
    await rowan.quick.leave();
    expect(rowan.deps.leaveParty).toHaveBeenCalledOnce();
    expect(rowan.state().pairing).toBeUndefined();
  });

  it('leaves the match when I block the opponent', async () => {
    const { rowan, freya } = await match();
    rowan.blocked.push('freya');
    await rowan.quick.lobbyChanged();
    await settle();
    expect(rowan.state().pairing).toBeUndefined();
    expect(freya.state().pairing).toMatchObject({ gone: 'left' });
  });

  it('notices an opponent who went silent, and that they are back', async () => {
    const { rowan } = await match();
    lobby.deaf.add('rowan');
    await settle(70_000);
    expect(rowan.state().pairing?.gone).toBe('silent');
    lobby.deaf.delete('rowan');
    await settle(5000);
    expect(rowan.state().pairing?.gone).toBeUndefined();
  });

  it('tells players who do not look about a seeker, but not again and again', async () => {
    const rowan = lobby.player('rowan');
    const freya = lobby.player('freya');
    await rowan.quick.search('salvo');
    await settle(60_000);
    expect(freya.deps.onSeeker).toHaveBeenCalledOnce();
    expect(freya.state().seekers).toMatchObject([{ agent: 'rowan', game: 'salvo' }]);
    await rowan.quick.cancelSearch();
    await settle();
    expect(freya.state().seekers).toEqual([]);
  });

  it('ignores a party from anybody but the opponent', async () => {
    const rowan = lobby.player('rowan');
    await rowan.quick.search('salvo');
    const invite = { networkSeed: 'trap', progenitor: null };
    const receive = (from: AgentPubKeyB64, message: object) =>
      rowan.quick.receive(from, JSON.stringify(message));
    receive('mallory', { type: 'pair-invite', id: 'x', invite });
    receive('freya', { type: 'pair', id: 'x', game: 'salvo', nickname: 'Freya' });
    await settle();
    receive('mallory', { type: 'pair-invite', id: 'x', invite });
    await settle();
    expect(rowan.deps.joinParty).not.toHaveBeenCalled();
    receive('freya', { type: 'pair-invite', id: 'x', invite });
    await settle();
    expect(rowan.deps.joinParty).toHaveBeenCalledOnce();
  });
});
