import { get } from '@holochain-open-dev/stores';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MatchMode } from './modes.js';
import { asQuickMatch, OpenMatches, type OpenMatchesDeps } from './open-matches.js';

const gameKey = (name: string) => `uhCAk${name[0].repeat(48)}`;

/** The lobby in memory: everybody hears everybody, except those who are deaf. */
class FakeLobby {
  readonly players = new Map<string, OpenMatches>();
  readonly deaf = new Set<string>();
  readonly sent: { from: string; to: string; content: string }[] = [];

  player(name: string, over: Partial<OpenMatchesDeps> = {}) {
    const blocked: string[] = [];
    const party = (seed: string) => {
      const bytes = new TextEncoder().encode(seed);
      return { party: { groupDnaHash: bytes, appletHash: bytes }, key: gameKey(name) };
    };
    const deps: OpenMatchesDeps = {
      myKey: () => name,
      nickname: () => name.toUpperCase(),
      blocked: () => blocked,
      visible: () => true,
      audience: async () =>
        [...this.players.keys()].filter((p) => p !== name && !blocked.includes(p)),
      send: async (content, to) => {
        for (const agent of to) {
          this.sent.push({ from: name, to: agent, content });
          if (!this.deaf.has(agent)) this.players.get(agent)?.receive(name, content);
        }
      },
      version: () => '1.0.0',
      hostParty: vi.fn(async () => {
        const seed = `party of ${name}`;
        return { ...party(seed), invite: { networkSeed: seed, progenitor: null } };
      }),
      joinParty: vi.fn(async (invite) => party(invite.networkSeed)),
      openParty: vi.fn(),
      leaveParty: vi.fn(),
      onGuest: vi.fn(),
      onStart: vi.fn(),
      knows: () => true,
      onInvite: vi.fn(),
      ...over,
    };
    const open = new OpenMatches(deps);
    this.players.set(name, open);
    void open.lobbyOpened();
    return { open, deps, blocked, state: () => get(open.state) };
  }
}

const settle = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

describe('OpenMatches', () => {
  let lobby: FakeLobby;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    lobby = new FakeLobby();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  type Player = ReturnType<FakeLobby['player']>;
  const join = async (player: Player) => {
    await player.open.join(player.state().matches[0]);
    await settle();
  };

  it('starts a full match by itself, with the same roster for all', async () => {
    const [anna, ben] = [lobby.player('anna'), lobby.player('ben')];
    await anna.open.host('ironhold', 'duel', false);
    expect(ben.state().matches).toMatchObject([
      { host: 'anna', nickname: 'ANNA', mode: 'duel', taken: 1, most: 2, sameVersion: true },
    ]);
    await join(ben);
    const [mine, theirs] = [anna.state().playing!, ben.state().playing!];
    expect(mine.roster).toBe(theirs.roster);
    expect(mine.players).toEqual([gameKey('anna'), gameKey('ben')]);
    expect([mine.seat, theirs.seat]).toEqual([0, 1]);
    expect(theirs.names).toEqual(['ANNA', 'BEN']);
    expect(ben.deps.openParty).toHaveBeenCalledOnce();
    expect(asQuickMatch(theirs)).toEqual({ round: 1, first: false, opponent: gameKey('anna') });
    // A match that began is on nobody's list.
    expect(lobby.player('cleo').state().matches).toEqual([]);
  });

  it('gives the last place to one player only', async () => {
    const [anna, ben, cleo] = ['anna', 'ben', 'cleo'].map((name) => lobby.player(name));
    await anna.open.host('ironhold', 'duel', false);
    const [match] = ben.state().matches;
    await Promise.all([ben.open.join(match), cleo.open.join(match)]);
    await settle();
    const playing = [ben, cleo].filter((p) => p.state().playing);
    expect(playing).toHaveLength(1);
    const [other] = [ben, cleo].filter((p) => !p.state().playing);
    expect(other.state().joining).toMatchObject({ status: 'over' });
    expect(other.deps.joinParty).not.toHaveBeenCalled();
  });

  it('invites everybody who came while the party was made, however long that takes', async () => {
    const slow = lobby.player('anna', {
      hostParty: async () => {
        await new Promise((resolve) => setTimeout(resolve, 90_000));
        const bytes = new Uint8Array([1]);
        const party = { groupDnaHash: bytes, appletHash: bytes };
        return { party, key: gameKey('anna'), invite: { networkSeed: 's', progenitor: null } };
      },
    });
    const [ben, cleo] = [lobby.player('ben'), lobby.player('cleo')];
    await slow.open.host('ironhold', 'free_for_all', false);
    await join(ben);
    await settle(20_000);
    await join(cleo);
    await settle(50_000);
    expect(ben.state().joining).toMatchObject({ status: 'seated', names: ['ANNA', 'BEN', 'CLEO'] });
    expect(slow.state().hosting!.guests).toHaveLength(2);
    expect(slow.state().hosting!.canStart).toBe(false);
    await settle(25_000);
    expect(cleo.deps.joinParty).toHaveBeenCalledOnce();
    // Three of four are enough, but the host decides.
    expect(slow.state()).toMatchObject({ playing: undefined, hosting: { canStart: true } });
    await slow.open.start();
    expect(cleo.state().playing).toMatchObject({ seat: 2, mode: 'free_for_all' });
  });

  it('lets the host decide who joins', async () => {
    const [anna, ben, cleo] = ['anna', 'ben', 'cleo'].map((name) => lobby.player(name));
    await anna.open.host('ironhold', 'duel', true);
    await join(ben);
    await join(cleo);
    expect(anna.deps.hostParty).not.toHaveBeenCalled();
    expect(anna.state().hosting!.asking.map((a) => a.agent)).toEqual(['ben', 'cleo']);
    expect(ben.state().joining!.status).toBe('waiting');
    await anna.open.decline('ben');
    expect(ben.state().joining).toMatchObject({ status: 'over', reason: 'declined' });
    await anna.open.accept('cleo');
    await settle();
    expect(cleo.state().playing).toBeDefined();
  });

  it('shows a match for invited players to nobody else', async () => {
    const [anna, ben, cleo] = ['anna', 'ben', 'cleo'].map((name) => lobby.player(name));
    await anna.open.host('ironhold', 'free_for_all', true, false);
    await anna.open.invite('ben', 'Ben');
    await settle(12_000);
    expect(ben.state().invites).toMatchObject([{ host: 'anna', approve: false }]);
    expect(ben.deps.onInvite).toHaveBeenCalledOnce();
    const heard = () => lobby.sent.filter((m) => m.from === 'anna' && m.to === 'cleo');
    // Not when she looks for matches, and not when she knows which one to ask for.
    await cleo.deps.send(JSON.stringify({ type: 'match-list' }), ['anna']);
    await settle();
    expect(heard()).toEqual([]);
    await cleo.open.join(ben.state().matches[0]);
    await settle();
    expect(cleo.state().joining).toMatchObject({ status: 'over', reason: 'gone' });
    // An invited player gets a place at once, although the host decides about others.
    await join(ben);
    expect(anna.state().hosting).toMatchObject({ guests: [{ agent: 'ben' }], invited: [] });
    expect(ben.state().invites).toEqual([]);
    await anna.open.leave();
    expect(heard().map((m) => JSON.parse(m.content).type)).toEqual(['match-no']);
  });

  it('takes no for an answer, and can ask again', async () => {
    const [anna, ben] = [lobby.player('anna'), lobby.player('ben')];
    await anna.open.host('ironhold', 'duel', false, false);
    await anna.open.invite('ben', 'Ben');
    await ben.open.declineInvite(ben.state().invites[0]);
    await settle(30_000);
    expect(ben.state()).toMatchObject({ invites: [], matches: [] });
    expect(anna.state().hosting!.invited).toEqual([
      { agent: 'ben', nickname: 'Ben', declined: true },
    ]);
    await anna.open.leave();
    await anna.open.host('ironhold', 'duel', false, false);
    await anna.open.invite('ben', 'Ben');
    await join(ben);
    expect(ben.state().playing).toMatchObject({ mode: 'duel', seat: 1 });
  });

  it('hears invitations only from friends and clan members', async () => {
    const anna = lobby.player('anna');
    const ben = lobby.player('ben', { knows: () => false });
    await anna.open.host('ironhold', 'duel', true);
    await anna.open.invite('ben', 'Ben');
    // On the public list it is a match like any other.
    expect(ben.state()).toMatchObject({ invites: [], matches: [{ approve: true }] });
    expect(ben.deps.onInvite).not.toHaveBeenCalled();
    await expect(ben.open.invite('anna', 'Anna')).rejects.toThrow();
  });

  it('frees the place of a player who is gone, and drops a host who is gone', async () => {
    const [anna, ben] = [lobby.player('anna'), lobby.player('ben')];
    await anna.open.host('ironhold', 'teams', false);
    await join(ben);
    lobby.deaf.add('anna');
    await settle(46_000);
    expect(anna.state().hosting!.guests).toEqual([]);
    lobby.deaf.clear();
    lobby.deaf.add('ben');
    await settle(46_000);
    expect(ben.state()).toMatchObject({ matches: [], joining: { status: 'over' } });
    expect(ben.deps.leaveParty).toHaveBeenCalledOnce();
  });

  it('takes the match off the list when the host closes it', async () => {
    const [anna, ben] = [lobby.player('anna'), lobby.player('ben')];
    await anna.open.host('ironhold', 'teams', false);
    await join(ben);
    await anna.open.leave();
    expect(ben.state()).toMatchObject({ matches: [], joining: { reason: 'gone' } });
    for (const p of [anna, ben]) expect(p.deps.leaveParty).toHaveBeenCalledOnce();
  });

  it('tells both when the party cannot be made', async () => {
    const hostParty = async () => {
      throw new Error('no');
    };
    const [anna, ben] = [lobby.player('anna', { hostParty }), lobby.player('ben')];
    await anna.open.host('ironhold', 'duel', false);
    await join(ben);
    expect(anna.state()).toMatchObject({ hosting: undefined, hostingFailed: true });
    expect(ben.state()).toMatchObject({ matches: [], joining: { reason: 'failed' } });
  });

  it('only plays with the same version of the game', async () => {
    const [anna, ben] = [lobby.player('anna'), lobby.player('ben', { version: () => '2' })];
    await anna.open.host('ironhold', 'duel', false);
    expect(ben.state().matches[0].sameVersion).toBe(false);
    await join(ben);
    expect(ben.state().joining).toMatchObject({ reason: 'version' });
  });

  it('shows nothing of a blocked player, and takes them out of my match', async () => {
    const [anna, ben] = [lobby.player('anna'), lobby.player('ben')];
    await anna.open.host('ironhold', 'teams', false);
    await join(ben);
    anna.blocked.push('ben');
    await anna.open.lobbyChanged();
    expect(anna.state().hosting!.guests).toEqual([]);
    await ben.open.host('ironhold', 'duel', false);
    expect(anna.state().matches).toEqual([]);
  });

  it('does not show that I am here when I hide', async () => {
    const [ben] = [lobby.player('ben')];
    lobby.player('anna', { visible: () => false });
    await settle(30_000);
    const id = 'a'.repeat(32);
    for (const message of [
      { type: 'match-list' },
      { type: 'match-ask', id, nickname: 'B', version: '1.0.0' },
      { type: 'match-here', id },
      { type: 'match-wait', id },
      { type: 'match-seat', id, invite: { networkSeed: 's', progenitor: null } },
    ]) {
      await ben.deps.send(JSON.stringify(message), ['anna']);
    }
    await settle();
    expect(lobby.sent.filter((m) => m.from === 'anna')).toEqual([]);
  });

  it('refuses a start that is not the match I chose', async () => {
    const [anna, ben] = [lobby.player('anna'), lobby.player('ben')];
    await anna.open.host('ironhold', 'teams', false);
    await join(ben);
    const { id } = ben.state().joining!.match;
    const start = (mode: MatchMode, players: string[]) => {
      const roster = JSON.stringify({ match_id: id, mode, game_version: '1.0.0', players });
      const names = players.map(() => 'X');
      return anna.deps.send(JSON.stringify({ type: 'match-start', id, roster, names }), ['ben']);
    };
    const four = ['anna', 'ben', 'cleo', 'dora'].map(gameKey);
    await start('duel', four.slice(0, 2));
    await start('teams', ['anna', 'cleo', 'dora', 'finn'].map(gameKey));
    await settle();
    expect(ben.state().playing).toBeUndefined();
    await start('teams', four);
    await settle();
    expect(ben.state().playing).toMatchObject({ seat: 1 });
  });
});
