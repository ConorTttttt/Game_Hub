import type { AgentPubKeyB64 } from '@holochain/client';
import { get } from '@holochain-open-dev/stores';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_LOBBY_SETTINGS,
  LobbyStore,
  type LobbyDeps,
  type LobbySettings,
  type ReadyParty,
} from './lobby-store.js';
import type { LobbyAdvert } from './lobby-view.js';

type Receive = (from: AgentPubKeyB64, content: string) => void;

/** A lobby in memory: adverts are there for all at once, and messages arrive at once. */
class FakeNetwork {
  adverts: LobbyAdvert[] = [];
  readonly receivers = new Map<string, Receive>();
  /** Players whose incoming messages get lost. */
  readonly deaf = new Set<string>();

  player(name: string, over: Partial<LobbyDeps> = {}, saved: Partial<LobbySettings> = {}) {
    let settings: LobbySettings = { ...DEFAULT_LOBBY_SETTINGS, ...saved };
    const party: ReadyParty = {
      groupDnaHash: new Uint8Array([1]),
      appletHash: new Uint8Array([2]),
    };
    const deps: LobbyDeps = {
      connect: async (receive) => {
        this.receivers.set(name, receive);
        return {
          myKey: name,
          postAdvert: async (advert) => {
            const hash = `advert-${this.adverts.length}`;
            this.adverts.push({ ...advert, hash, author: name, postedAt: Date.now() });
          },
          withdrawAdvert: async (hash) => {
            this.adverts = this.adverts.filter((a) => a.hash !== hash);
          },
          adverts: async () => [...this.adverts],
          arrive: async () => {},
          recentAgents: async () => [...this.receivers.keys()],
          send: async (content, to) => {
            for (const agent of to) {
              if (!this.deaf.has(agent)) this.receivers.get(agent)?.(name, content);
            }
          },
        };
      },
      disconnect: async () => void this.receivers.delete(name),
      hostParty: vi.fn(async () => ({
        party,
        invite: { networkSeed: `party-of-${name}`, progenitor: null },
      })),
      joinParty: vi.fn(async () => party),
      openParty: vi.fn(),
      playing: () => undefined,
      loadSettings: () => settings,
      saveSettings: (s) => (settings = s),
      onRequest: vi.fn(),
      onNewAdvert: vi.fn(),
      ...over,
    };
    const store = new LobbyStore(deps);
    return { store, deps, state: () => get(store.state) };
  }
}

const salvo = { game: 'salvo', note: '', players: 1, startsAt: undefined };

describe('LobbyStore', () => {
  let network: FakeNetwork;
  beforeEach(() => {
    vi.useFakeTimers();
    network = new FakeNetwork();
  });
  afterEach(() => vi.useRealTimers());
  const settle = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

  async function rowanAndFreya() {
    const rowan = network.player('rowan');
    const freya = network.player('freya');
    await rowan.store.goOnline('Rowan');
    await freya.store.goOnline('Freya');
    await settle();
    return { rowan, freya };
  }

  it('shows players to each other with the games they would play', async () => {
    const { rowan, freya } = await rowanAndFreya();
    await freya.store.setInterest('imposter', true);
    await settle();
    expect(rowan.state().online).toMatchObject([{ nickname: 'Freya', games: ['imposter'] }]);
    expect(freya.state().online).toMatchObject([{ nickname: 'Rowan' }]);
  });

  it('removes a player who leaves, and one who just disappears', async () => {
    const { rowan, freya } = await rowanAndFreya();
    await freya.store.goOffline();
    await settle();
    expect(rowan.state().online).toEqual([]);

    await freya.store.goOnline();
    await settle();
    expect(rowan.state().online).toHaveLength(1);
    network.receivers.delete('freya');
    network.deaf.add('rowan');
    await settle(80_000);
    expect(rowan.state().online).toEqual([]);
  });

  it('brings both into one party after both agreed, and closes the advert', async () => {
    const { rowan, freya } = await rowanAndFreya();
    await rowan.store.advertise(salvo);
    await settle(8_000);
    const [advert] = freya.state().adverts;
    await freya.store.ask(advert);
    await settle();
    expect(rowan.deps.onRequest).toHaveBeenCalledOnce();
    expect(rowan.deps.hostParty).not.toHaveBeenCalled();

    await rowan.store.accept(rowan.state().requests[0]);
    await settle();
    expect(freya.deps.joinParty).toHaveBeenCalledWith(
      { networkSeed: 'party-of-rowan', progenitor: null },
      advert,
      'Freya',
    );
    expect(freya.state().asked[advert.hash]).toBe('joined');
    expect(rowan.deps.openParty).toHaveBeenCalledOnce();
    expect(freya.deps.openParty).toHaveBeenCalledOnce();
    expect(network.adverts).toEqual([]);
  });

  it('puts everybody who is accepted into the same party', async () => {
    const { rowan, freya } = await rowanAndFreya();
    const sam = network.player('sam');
    await sam.store.goOnline('Sam');
    await rowan.store.advertise({ ...salvo, players: 2 });
    await settle(8_000);
    await freya.store.ask(freya.state().adverts[0]);
    await sam.store.ask(sam.state().adverts[0]);
    await settle();
    await Promise.all(rowan.state().requests.map((r) => rowan.store.accept(r)));
    await settle();
    expect(rowan.deps.hostParty).toHaveBeenCalledOnce();
    expect(freya.deps.joinParty).toHaveBeenCalledOnce();
    expect(sam.deps.joinParty).toHaveBeenCalledOnce();
  });

  it('gets the answer through when a message is lost', async () => {
    const { rowan, freya } = await rowanAndFreya();
    await rowan.store.advertise({ ...salvo, players: 2 });
    await settle(8_000);
    await freya.store.ask(freya.state().adverts[0]);
    await settle();
    network.deaf.add('freya');
    await rowan.store.accept(rowan.state().requests[0]);
    await settle();
    expect(freya.deps.joinParty).not.toHaveBeenCalled();
    network.deaf.delete('freya');
    await settle(20_000);
    expect(freya.deps.joinParty).toHaveBeenCalledOnce();
  });

  it('ignores an invite that I did not ask for', async () => {
    const { rowan, freya } = await rowanAndFreya();
    await rowan.store.advertise(salvo);
    await settle(8_000);
    const invite = { networkSeed: 'trap', progenitor: null };
    const { hash } = freya.state().adverts[0];
    const accept = JSON.stringify({ type: 'accept', advert: hash, invite });
    network.receivers.get('freya')!('rowan', accept);
    await freya.store.ask(freya.state().adverts[0]);
    network.receivers.get('freya')!('mallory', accept);
    await settle();
    expect(freya.deps.joinParty).not.toHaveBeenCalled();
  });

  it('hears nothing more from a blocked player', async () => {
    const { rowan, freya } = await rowanAndFreya();
    await rowan.store.advertise(salvo);
    rowan.store.block('freya');
    await settle(20_000);
    expect(rowan.state().online).toEqual([]);
    await freya.store.ask(freya.state().adverts[0]);
    await settle();
    expect(rowan.deps.onRequest).not.toHaveBeenCalled();
  });

  it('tells me about new adverts for the games that I would play', async () => {
    const { rowan, freya } = await rowanAndFreya();
    await freya.store.setInterest('salvo', true);
    await settle(8_000);
    await rowan.store.advertise({ ...salvo, game: 'chess' });
    await rowan.store.advertise(salvo);
    await settle(8_000);
    expect(freya.deps.onNewAdvert).toHaveBeenCalledOnce();
    expect(rowan.deps.onNewAdvert).not.toHaveBeenCalled();
  });

  it('lets the player ask again after the party could not be made', async () => {
    const { rowan, freya } = await rowanAndFreya();
    vi.mocked(rowan.deps.hostParty).mockRejectedValueOnce(new Error('no disk'));
    await rowan.store.advertise(salvo);
    await settle(8_000);
    await freya.store.ask(freya.state().adverts[0]);
    await settle();
    await expect(rowan.store.accept(rowan.state().requests[0])).rejects.toThrow('no disk');
    await settle(20_000);
    expect(rowan.state().requests).toHaveLength(1);
    await rowan.store.accept(rowan.state().requests[0]);
    await settle();
    expect(freya.deps.joinParty).toHaveBeenCalledOnce();
  });

  it('stays out unless I went in before', async () => {
    const out = network.player('rowan');
    await out.store.resume();
    expect(out.state().status).toBe('off');
    const back = network.player('freya', {}, { on: true, nickname: 'Freya' });
    await back.store.resume();
    expect(back.state().status).toBe('on');
  });
});
