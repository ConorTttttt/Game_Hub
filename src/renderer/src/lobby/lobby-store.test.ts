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
import { friendCode } from './friend-code.js';
import type { LobbyAdvert } from './lobby-view.js';

type Receive = (from: AgentPubKeyB64, content: string) => void;

const partyKey = (name: string) => `party-key-of-${name}`;
/** Player names in the form of keys, as a party request carries a key. */
const ROWAN = `uhCAk${'r'.repeat(48)}`;
const FREYA = `uhCAk${'f'.repeat(48)}`;
const MALLORY = `uhCAk${'m'.repeat(48)}`;
const PARTY = new Uint8Array([9]);

/** A lobby in memory: adverts are there for all at once, and messages arrive at once. */
class FakeNetwork {
  adverts: LobbyAdvert[] = [];
  readonly receivers = new Map<string, Receive>();
  readonly members = new Map<string, LobbyStore>();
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
      // A party in memory: every player is a member, under a key of their own.
      sendInParty: async (_group, to, content) =>
        this.members.get(to)?.receiveInParty(partyKey(name), content),
      hasGame: (game) => game !== 'unknown',
      onFriendRequest: vi.fn(),
      onInvite: vi.fn(),
      onInviteDeclined: vi.fn(),
      receiveReport: () => false,
      receiveQuickMatch: () => false,
      receiveOpenMatches: () => false,
      receiveClans: () => false,
      receiveCareers: () => false,
      clanMates: () => [],
      clanTag: () => undefined,
      sendReports: () => {},
      ...over,
    };
    const store = new LobbyStore(deps);
    this.members.set(partyKey(name), store);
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

  it('shows the status that a player wrote, also after they come back', async () => {
    const { rowan, freya } = await rowanAndFreya();
    await freya.store.setStatusText(' back at 8 ');
    await settle();
    expect(rowan.state().online).toMatchObject([{ text: 'back at 8' }]);
    await freya.store.goOffline();
    await freya.store.goOnline();
    await settle();
    expect(rowan.state().online).toMatchObject([{ text: 'back at 8' }]);
    await freya.store.setStatusText('');
    await settle();
    expect(rowan.state().online).toMatchObject([{ text: '' }]);
  });

  it('puts the clan tag in front of the nickname of players who show it', async () => {
    const rowan = network.player('rowan', { clanTag: () => 'OWL' });
    const freya = network.player('freya');
    await rowan.store.goOnline('Rowan');
    await freya.store.goOnline('Freya');
    await settle();
    expect(freya.state().online).toMatchObject([{ nickname: '[OWL] Rowan' }]);
    expect(rowan.state().settings.nickname).toBe('Rowan');
  });

  it('shows who is away', async () => {
    const { rowan, freya } = await rowanAndFreya();
    await freya.store.setVisibility('away');
    await settle();
    expect(rowan.state().online).toMatchObject([{ away: true }]);
    await freya.store.setVisibility('online');
    await settle();
    expect(rowan.state().online).toMatchObject([{ away: false }]);
  });

  it('hides a player who appears offline, who still sees the others', async () => {
    const { rowan, freya } = await rowanAndFreya();
    await freya.store.advertise(salvo);
    await freya.store.setVisibility('hidden');
    await settle();
    expect(rowan.state().online).toEqual([]);
    expect(network.adverts).toEqual([]);
    await settle(80_000);
    expect(rowan.state().online).toEqual([]);
    expect(freya.state().online).toMatchObject([{ nickname: 'Rowan' }]);
    await freya.store.setVisibility('online');
    await settle();
    expect(rowan.state().online).toMatchObject([{ nickname: 'Freya' }]);
  });

  it('sends nothing at all when a hidden player comes, meets others and goes', async () => {
    const rowan = network.player('rowan');
    const freya = network.player('freya', {}, { visibility: 'hidden', nickname: 'Freya' });
    const heard = vi.fn();
    await rowan.store.goOnline('Rowan');
    const receive = network.receivers.get('rowan')!;
    network.receivers.set('rowan', (from, content) => {
      heard();
      receive(from, content);
    });
    await freya.store.goOnline();
    await settle(60_000);
    expect(freya.state().online).toHaveLength(1);
    await freya.store.goOffline();
    await settle();
    expect(heard).not.toHaveBeenCalled();
  });

  it('stays hidden when it hides during a report', async () => {
    const { rowan, freya } = await rowanAndFreya();
    const reporting = freya.store.report();
    await freya.store.setVisibility('hidden');
    await reporting;
    await settle();
    expect(rowan.state().online).toEqual([]);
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

  it('closes the advert after a party that took long to set up', async () => {
    const { rowan, freya } = await rowanAndFreya();
    const { hostParty } = rowan.deps;
    rowan.deps.hostParty = async (...args) => {
      await new Promise((resolve) => setTimeout(resolve, 60_000));
      return hostParty(...args);
    };
    await rowan.store.advertise(salvo);
    await settle(8_000);
    await freya.store.ask(freya.state().adverts[0]);
    await settle();
    const accepted = rowan.store.accept(rowan.state().requests[0]);
    await settle(60_000);
    await accepted;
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
    rowan.store.block('freya', 'Freya');
    await settle();
    expect(freya.state().online).toEqual([]);
    await settle(20_000);
    expect(rowan.state().online).toEqual([]);
    expect(freya.state().online).toEqual([]);
    await freya.store.ask(freya.state().adverts[0]);
    await settle();
    expect(rowan.deps.onRequest).not.toHaveBeenCalled();
  });

  it('remembers the name of a blocked player, and sees them again once unblocked', async () => {
    const { rowan, freya } = await rowanAndFreya();
    rowan.store.block('freya', 'Freya');
    expect(rowan.state().settings).toMatchObject({
      blocked: ['freya'],
      blockedNames: { freya: 'Freya' },
    });
    rowan.store.unblock('freya');
    expect(rowan.state().settings).toMatchObject({ blocked: [], blockedNames: {} });
    await settle(20_000);
    expect(rowan.state().online).toMatchObject([{ nickname: 'Freya' }]);
    expect(freya.state().online).toMatchObject([{ nickname: 'Rowan' }]);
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

  describe('friends', () => {
    async function players() {
      const rowan = network.player(ROWAN);
      const freya = network.player(FREYA);
      await rowan.store.goOnline('Rowan');
      await freya.store.goOnline('Freya');
      await settle();
      return { rowan, freya };
    }
    async function friends() {
      const both = await players();
      await both.rowan.store.addFriend(FREYA, 'Freya');
      await settle();
      await both.freya.store.acceptFriend(both.freya.state().friendRequests[0]);
      await settle();
      return both;
    }
    const listOf = (player: { state: () => { settings: LobbySettings } }) =>
      player.state().settings.friends.map(({ nickname, state, partyKey, claim }) => ({
        nickname,
        state,
        partyKey,
        claim,
      }));
    const friend = (nickname: string, key?: string) => ({
      nickname,
      state: 'friends',
      partyKey: key,
      claim: undefined,
    });

    it('become so when both agree', async () => {
      const { rowan, freya } = await players();
      await rowan.store.addFriend(FREYA, 'Freya');
      await settle(40_000);
      expect(listOf(rowan)).toMatchObject([{ nickname: 'Freya', state: 'asked' }]);
      expect(freya.deps.onFriendRequest).toHaveBeenCalledOnce();
      expect(listOf(freya)).toEqual([]);

      await freya.store.acceptFriend(freya.state().friendRequests[0]);
      await settle();
      expect(listOf(rowan)).toEqual([friend('Freya')]);
      expect(listOf(freya)).toEqual([friend('Rowan')]);
      expect(freya.state().friendRequests).toEqual([]);
    });

    it('become so when both ask', async () => {
      const { rowan, freya } = await players();
      await rowan.store.addFriend(FREYA, 'Freya');
      await settle();
      await freya.store.addFriend(ROWAN, 'Rowan');
      await settle();
      expect(listOf(rowan)).toEqual([friend('Freya')]);
      expect(listOf(freya)).toEqual([friend('Rowan')]);
    });

    it('get the answer when a message is lost', async () => {
      const { rowan, freya } = await players();
      await rowan.store.addFriend(FREYA, 'Freya');
      await settle();
      network.deaf.add(ROWAN);
      await freya.store.acceptFriend(freya.state().friendRequests[0]);
      await settle();
      expect(listOf(rowan)).toMatchObject([{ state: 'asked' }]);
      network.deaf.delete(ROWAN);
      await settle(20_000);
      expect(listOf(rowan)).toEqual([friend('Freya')]);
    });

    it('takes a request back when it is declined, and does not show it again', async () => {
      const { rowan, freya } = await players();
      await rowan.store.addFriend(FREYA, 'Freya');
      await settle();
      await freya.store.declineFriend(freya.state().friendRequests[0]);
      await settle();
      expect(listOf(rowan)).toEqual([]);
      await rowan.store.addFriend(FREYA, 'Freya');
      await settle(20_000);
      expect(freya.state().friendRequests).toEqual([]);
      expect(freya.deps.onFriendRequest).toHaveBeenCalledOnce();
    });

    it('removes both from the lists, even when one is away', async () => {
      const { rowan, freya } = await friends();
      await freya.store.goOffline();
      await settle();
      await rowan.store.removeFriend(FREYA);
      expect(listOf(freya)).toEqual([friend('Rowan')]);
      await freya.store.goOnline();
      await settle();
      expect(listOf(rowan)).toEqual([]);
      expect(listOf(freya)).toEqual([]);
    });

    it('follows a new nickname, and forgets a blocked friend', async () => {
      const { rowan, freya } = await friends();
      await freya.store.goOffline();
      await freya.store.goOnline('Freya the bold');
      await settle();
      expect(listOf(rowan)).toEqual([friend('Freya the bold')]);
      rowan.store.block(FREYA, 'Freya');
      await settle();
      expect(listOf(rowan)).toEqual([]);
      expect(listOf(freya)).toEqual([]);
    });

    it('sees a friend whom the network does not list', async () => {
      const { rowan, freya } = await friends();
      await rowan.store.goOffline();
      await freya.store.goOffline();
      for (const player of [rowan, freya]) {
        const { connect } = player.deps;
        player.deps.connect = async (receive) => ({
          ...(await connect(receive)),
          recentAgents: async () => [],
        });
        await player.store.goOnline();
      }
      await settle();
      expect(rowan.state().online).toMatchObject([{ agent: FREYA }]);
      expect(freya.state().online).toMatchObject([{ agent: ROWAN }]);
    });

    it('recognizes a party member by the code that they were given', async () => {
      const { rowan, freya } = await players();
      await rowan.store.askPartyMember(PARTY, partyKey(FREYA));
      await settle();
      expect(freya.state().friendRequests).toMatchObject([
        { agent: ROWAN, claim: { partyKey: partyKey(ROWAN) } },
      ]);
      await freya.store.acceptFriend(freya.state().friendRequests[0]);
      await settle();
      expect(listOf(rowan)).toEqual([friend('Freya', partyKey(FREYA))]);
      expect(listOf(freya)).toEqual([friend('Rowan', partyKey(ROWAN))]);
    });

    it('accepts a party request outside the lobby, and answers once inside', async () => {
      const rowan = network.player(ROWAN);
      const freya = network.player(FREYA);
      await rowan.store.goOnline('Rowan');
      await rowan.store.askPartyMember(PARTY, partyKey(FREYA));
      await freya.store.acceptFriend(freya.state().friendRequests[0]);
      expect(listOf(rowan)).toEqual([]);
      await freya.store.goOnline('Freya');
      await settle();
      expect(listOf(rowan)).toEqual([friend('Freya', partyKey(FREYA))]);
      expect(listOf(freya)).toEqual([friend('Rowan', partyKey(ROWAN))]);
    });

    it('links lobby friends who meet in a party', async () => {
      const { rowan, freya } = await friends();
      await rowan.store.askPartyMember(PARTY, partyKey(FREYA));
      await settle();
      expect(listOf(rowan)).toEqual([friend('Freya', partyKey(FREYA))]);
      expect(listOf(freya)).toEqual([friend('Rowan', partyKey(ROWAN))]);
      expect(freya.state().friendRequests).toEqual([]);
    });

    it('become so with a code, also when the other is away at first', async () => {
      const rowan = network.player(ROWAN);
      const freya = network.player(FREYA);
      await rowan.store.goOnline('Rowan');
      const code = friendCode({ agent: FREYA, nickname: 'Freya' });
      expect(await rowan.store.addFriendByCode(code)).toEqual({
        result: 'asked',
        nickname: 'Freya',
      });
      await freya.store.goOnline('Freya');
      await settle(20_000);
      const [request] = freya.state().friendRequests;
      expect(request).toMatchObject({ agent: ROWAN, nickname: 'Rowan' });
      const back = friendCode({ agent: ROWAN, nickname: 'Rowan' });
      expect(await freya.store.addFriendByCode(back)).toMatchObject({ result: 'friends' });
      await settle();
      expect(listOf(rowan)).toEqual([friend('Freya')]);
      expect(await rowan.store.addFriendByCode(code)).toMatchObject({ result: 'known' });
    });

    it('stop being blocked when I enter their code', async () => {
      const { rowan } = await players();
      rowan.store.block(FREYA, 'Freya');
      await settle();
      await rowan.store.addFriendByCode(friendCode({ agent: FREYA, nickname: 'Freya' }));
      expect(rowan.state().settings).toMatchObject({ blocked: [], blockedNames: {} });
      expect(listOf(rowan)).toEqual([{ ...friend('Freya'), state: 'asked' }]);
    });

    it('refuses my own code and other texts', async () => {
      const { rowan } = await players();
      const mine = friendCode({ agent: ROWAN, nickname: 'Rowan' });
      expect(await rowan.store.addFriendByCode(mine)).toEqual({ result: 'mine' });
      expect(await rowan.store.addFriendByCode('hello')).toEqual({ result: 'invalid' });
      expect(listOf(rowan)).toEqual([]);
    });

    it('does not take a party member for a friend whose key they claim', async () => {
      const { rowan, freya } = await friends();
      const ask = JSON.stringify({ lobbyKey: ROWAN, nickname: 'Rowan', code: 'made-up' });
      freya.store.receiveInParty(partyKey(MALLORY), ask);
      await settle();
      expect(listOf(freya)).toEqual([friend('Rowan')]);
      expect(listOf(rowan)).toEqual([friend('Freya')]);
    });

    it('does not let a removed friend come back with an old code', async () => {
      const { rowan, freya } = await players();
      await rowan.store.askPartyMember(PARTY, partyKey(FREYA));
      const [{ claim }] = freya.state().friendRequests;
      await freya.store.acceptFriend(freya.state().friendRequests[0]);
      await settle();
      await rowan.store.removeFriend(FREYA);
      await settle();
      const again = { type: 'friend', nickname: 'Freya', sure: false, code: claim!.code };
      network.receivers.get(ROWAN)!(FREYA, JSON.stringify(again));
      await settle();
      expect(listOf(rowan)).toEqual([]);
      expect(rowan.state().friendRequests).toHaveLength(1);
    });

    it('end up in a new party after an accepted invitation', async () => {
      const { rowan, freya } = await friends();
      await rowan.store.invite(FREYA, 'salvo');
      await settle();
      expect(freya.deps.onInvite).toHaveBeenCalledOnce();
      expect(rowan.deps.hostParty).not.toHaveBeenCalled();
      await freya.store.ask(freya.state().invites[0]);
      await settle(20_000);
      expect(rowan.deps.hostParty).toHaveBeenCalledOnce();
      expect(freya.deps.joinParty).toHaveBeenCalledOnce();
      expect(rowan.deps.openParty).toHaveBeenCalledOnce();
      expect(freya.deps.openParty).toHaveBeenCalledOnce();
      expect(freya.state().invites).toEqual([]);
      expect(rowan.state().sentInvites).toMatchObject([{ status: 'accepted' }]);
      expect(rowan.deps.onRequest).not.toHaveBeenCalled();
    });

    it('can invite again after a declined invitation', async () => {
      const { rowan, freya } = await friends();
      await rowan.store.invite(FREYA, 'salvo');
      await settle();
      await freya.store.declineInvite(freya.state().invites[0]);
      await settle(20_000);
      expect(rowan.deps.onInviteDeclined).toHaveBeenCalledExactlyOnceWith('Freya');
      expect(freya.state().invites).toEqual([]);
      await rowan.store.invite(FREYA, 'salvo');
      await settle();
      expect(freya.state().invites).toHaveLength(1);
    });

    it('gets an invitation and its answer through when messages are lost', async () => {
      const { rowan, freya } = await friends();
      network.deaf.add(FREYA);
      await rowan.store.invite(FREYA, 'salvo');
      await settle();
      network.deaf.delete(FREYA);
      await settle(20_000);
      expect(freya.state().invites).toHaveLength(1);
      network.deaf.add(ROWAN);
      await freya.store.ask(freya.state().invites[0]);
      await settle();
      network.deaf.delete(ROWAN);
      await settle(20_000);
      expect(freya.deps.joinParty).toHaveBeenCalledOnce();
    });

    it('drops an invitation that nobody answers', async () => {
      const { rowan, freya } = await friends();
      await rowan.store.invite(FREYA, 'salvo');
      await settle(11 * 60_000);
      expect(freya.state().invites).toEqual([]);
      expect(rowan.state().sentInvites).toEqual([]);
    });

    it('declines a game that my store lacks, and ignores strangers', async () => {
      const { rowan, freya } = await friends();
      await rowan.store.invite(FREYA, 'unknown');
      await settle();
      expect(freya.state().invites).toEqual([]);
      expect(rowan.deps.onInviteDeclined).toHaveBeenCalledOnce();
      const invite = JSON.stringify({ type: 'invite', advert: 'x', game: 'salvo' });
      network.receivers.get(FREYA)!(MALLORY, invite);
      await settle();
      expect(freya.state().invites).toEqual([]);
    });
  });
});
