import { get, writable } from '@holochain-open-dev/stores';
import { describe, expect, it, vi } from 'vitest';
import { MAX_REPORTS, NO_SAFETY, SafetyStore, type SafetySettings } from './safety-store.js';

type Friend = { agent: string; partyKey?: string };

function setup(saved: Partial<SafetySettings> = {}, friends: Friend[] = []) {
  let settings: SafetySettings = { ...NO_SAFETY, ...saved };
  const lobby = {
    state: writable({ settings: { friends } }),
    block: vi.fn(),
    unblock: vi.fn(),
  };
  const forgetMember = vi.fn();
  const deps = {
    load: () => settings,
    save: (value: SafetySettings) => (settings = value),
    lobby,
    forgetMember,
  };
  const store = new SafetyStore(deps);
  return { store, lobby, forgetMember, saved: () => settings, state: () => get(store.state) };
}

const mallory = { place: 'party', agent: 'party-m', nickname: 'Mallory', said: [] } as const;
const lobbyMallory = { ...mallory, place: 'lobby', agent: 'lobby-m' } as const;

describe('SafetyStore', () => {
  it('blocks a party member in every party, and remembers it', () => {
    const { store, lobby, forgetMember, saved } = setup();
    store.block(mallory);
    store.block(mallory);
    expect(store.isMemberBlocked('party-m')).toBe(true);
    expect(saved().blockedMembers).toMatchObject([{ agent: 'party-m', nickname: 'Mallory' }]);
    expect(forgetMember).toHaveBeenCalledWith('party-m');
    expect(lobby.block).not.toHaveBeenCalled();
    store.unblockMember('party-m');
    expect(saved().blockedMembers).toEqual([]);
  });

  it('blocks a lobby player in the lobby only, when their party key is not known', () => {
    const { store, lobby, state } = setup();
    store.block(lobbyMallory);
    expect(lobby.block).toHaveBeenCalledWith('lobby-m', 'Mallory');
    expect(state().blockedMembers).toEqual([]);
  });

  it('blocks a friend in both places, whichever one I block them in', () => {
    for (const subject of [mallory, lobbyMallory]) {
      const { store, lobby } = setup({}, [
        { agent: 'lobby-m', partyKey: 'party-m' },
        { agent: 'lobby-f' },
      ]);
      store.block(subject);
      expect(lobby.block.mock.calls).toEqual([['lobby-m', 'Mallory']]);
      expect(store.isMemberBlocked('party-m')).toBe(true);
    }
  });

  it('masks words once the filter is on', () => {
    const { store, saved } = setup();
    store.setWordFilter({ words: ['darn'] });
    expect(get(store.mask)('darn')).toBe('darn');
    store.setWordFilter({ on: true });
    expect(get(store.mask)('darn')).toBe('••••');
    expect(saved().wordFilter).toEqual({ on: true, words: ['darn'] });
  });

  it('keeps a report with what the player wrote, newest first, until I delete it', () => {
    const { store, state, saved } = setup();
    store.report(
      { ...mallory, said: [{ text: 'x'.repeat(900), at: 5 }] },
      'harassment',
      ' rude ',
      false,
    );
    store.report(lobbyMallory, 'spam', '', false);
    const [second, first] = state().reports;
    expect(second).toMatchObject({ reason: 'spam', player: { place: 'lobby', agent: 'lobby-m' } });
    expect(first).toMatchObject({ reason: 'harassment', note: 'rude' });
    expect(first.said[0].text.length).toBeLessThanOrEqual(501);
    store.deleteReport(first.id);
    expect(saved().reports.map((r) => r.id)).toEqual([second.id]);
  });

  it('keeps a limited number of reports', () => {
    const { store, state } = setup();
    for (let i = 0; i < MAX_REPORTS + 2; i++) store.report(mallory, 'other', `${i}`, false);
    expect(state().reports).toHaveLength(MAX_REPORTS);
    expect(state().reports[0].note).toBe(`${MAX_REPORTS + 1}`);
  });
});
