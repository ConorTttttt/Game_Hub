import { get } from '@holochain-open-dev/stores';
import type { SignedResults } from '@theweave/api';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseCareerMessage } from './career-messages.js';
import { EMPTY_RECORD, type CareerRecord } from './career-record.js';
import { CareerStore, NO_CAREER, type CareerSettings } from './career-store.js';

const lobbyKey = (name: string) => `uhCAk${`${name}-lobby`.padEnd(48, '_')}`;
const recordsKey = (name: string) => `uhCAk${`${name}-records`.padEnd(48, '_')}`;
/** As long as a real signature, and different for each pair of keys. */
const proofOf = (player: string, owner: string) =>
  `${btoa(`${player}|${owner}`).replace(/=/g, '').slice(60).padEnd(86, 'A').slice(0, 86)}==`;

const won = (count: number): CareerRecord => ({
  ...EMPTY_RECORD,
  modes: [
    {
      mode: 'duel',
      kind: 'versus',
      won: count,
      drew: 0,
      lost: 0,
      finished: 0,
      kills: 10 * count,
      best: 10,
    },
  ],
});

/** A lobby in which all are friends, and the network of results, in memory. */
class World {
  readonly stores = new Map<string, CareerStore>();
  readonly records = new Map<string, CareerRecord>();
  readonly away = new Set<string>();
  readonly strangers = new Set<string>();
  readonly sent: { from: string; to: string }[] = [];

  player(name: string, saved: Partial<CareerSettings> = {}) {
    const me = lobbyKey(name);
    const disk = { settings: { ...NO_CAREER, ...saved } };
    const others = () => [...this.stores.keys()].filter((k) => k !== me);
    const disconnect = vi.fn(async () => {});
    const store = new CareerStore({
      connect: async () => ({
        myKey: recordsKey(name),
        record: async (player) => this.records.get(player) ?? EMPTY_RECORD,
        myMatches: async () => [],
        sign: async (owner) => proofOf(recordsKey(name), owner),
        check: async ({ player, proof }, owner) => proof === proofOf(player, owner),
        results: {} as SignedResults,
      }),
      disconnect,
      lobbyKey: () => (this.away.has(me) ? undefined : me),
      circle: () => others().filter((k) => !this.strangers.has(k) && !this.strangers.has(me)),
      reachable: () => (this.away.has(me) ? [] : others().filter((k) => !this.away.has(k))),
      send: async (content, to) => {
        for (const agent of to) {
          this.sent.push({ from: me, to: agent });
          if (!this.away.has(agent)) this.stores.get(agent)!.receive(me, content);
        }
      },
      loadSettings: () => disk.settings,
      saveSettings: (settings) => (disk.settings = settings),
    });
    this.stores.set(me, store);
    return { store, disk, disconnect, state: () => get(store.state) };
  }
}

describe('careers', () => {
  let world: World;
  beforeEach(() => {
    vi.useFakeTimers();
    world = new World();
  });
  afterEach(() => vi.useRealTimers());
  const settle = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

  async function rowanAndFreya() {
    const [rowan, freya] = [world.player('rowan'), world.player('freya')];
    world.records.set(recordsKey('rowan'), won(1));
    world.records.set(recordsKey('freya'), won(2));
    await rowan.store.turnOn();
    await freya.store.turnOn();
    await settle();
    return { rowan, freya };
  }

  it('show friends each other’s records, and do not keep asking', async () => {
    const { rowan, freya } = await rowanAndFreya();
    await settle(60_000);
    expect(rowan.state().records[lobbyKey('freya')]).toEqual(won(2));
    expect(freya.state().records[lobbyKey('rowan')]).toEqual(won(1));
    expect(rowan.state().mine).toEqual(won(1));
    expect(rowan.store.results).toBeDefined();
    const count = world.sent.length;
    await settle(120_000);
    expect(world.sent).toHaveLength(count);
  });

  it('do not reach strangers, and nobody learns mine from a message to them', async () => {
    world.strangers.add(lobbyKey('freya'));
    const { rowan, freya } = await rowanAndFreya();
    await settle(60_000);
    expect(world.sent).toEqual([]);
    const claim = {
      player: recordsKey('freya'),
      proof: proofOf(recordsKey('freya'), lobbyKey('freya')),
    };
    rowan.store.receive(lobbyKey('freya'), JSON.stringify({ type: 'career', claim, ask: true }));
    await settle();
    expect(world.sent).toEqual([]);
    expect(rowan.disk.settings.players).toEqual({});
    expect(freya.disk.settings.players).toEqual({});
  });

  it('cannot be borrowed from a better player', async () => {
    const { rowan } = await rowanAndFreya();
    const mallory = lobbyKey('mallory');
    world.player('mallory');
    const claim = {
      player: recordsKey('freya'),
      proof: proofOf(recordsKey('freya'), lobbyKey('freya')),
    };
    rowan.store.receive(mallory, JSON.stringify({ type: 'career', claim, ask: false }));
    await settle();
    expect(rowan.disk.settings.players).not.toHaveProperty(mallory);
  });

  it('disappear from the others when a player hides theirs, also if they were away', async () => {
    const { rowan, freya } = await rowanAndFreya();
    world.away.add(lobbyKey('rowan'));
    await freya.store.setShow(false);
    await settle(40_000);
    expect(rowan.state().records).toHaveProperty(lobbyKey('freya'));
    world.away.clear();
    await settle(40_000);
    expect(rowan.disk.settings.players[lobbyKey('freya')]).toBeNull();
    expect(rowan.state().records).toEqual({});
    // Whoever hides still sees those who do not.
    expect(freya.state().records).toHaveProperty(lobbyKey('rowan'));
    await freya.store.setShow(true);
    await settle();
    expect(rowan.state().records[lobbyKey('freya')]).toEqual(won(2));
  });

  it('send nothing while the player is hidden or has not started', async () => {
    world.away.add(lobbyKey('rowan'));
    const rowan = world.player('rowan');
    const freya = world.player('freya');
    await rowan.store.turnOn();
    await settle(60_000);
    expect(world.sent).toEqual([]);
    world.away.clear();
    await settle(20_000);
    expect(world.sent.some((s) => s.from === lobbyKey('freya'))).toBe(false);
    expect(freya.state().status).toBe('off');
  });

  it('are read again while somebody looks, and can be paused', async () => {
    const { rowan } = await rowanAndFreya();
    world.records.set(recordsKey('rowan'), won(5));
    await settle(30_000);
    expect(rowan.state().mine).toEqual(won(1));
    const stop = rowan.store.watch();
    await settle();
    expect(rowan.state().mine).toEqual(won(5));
    world.records.set(recordsKey('rowan'), won(6));
    await settle(10_000);
    expect(rowan.state().mine).toEqual(won(6));
    stop();
    await rowan.store.turnOff();
    expect(rowan.state()).toMatchObject({ status: 'off', mine: undefined, records: {} });
    expect(rowan.disconnect).toHaveBeenCalledOnce();
    expect(rowan.store.results).toBeUndefined();
    expect(rowan.disk.settings.on).toBe(false);
  });

  it('refuse messages that are malformed', () => {
    const claim = { player: recordsKey('a'), proof: proofOf('a', 'b') };
    const parse = (m: unknown) => parseCareerMessage(JSON.stringify(m));
    expect(parse({ type: 'career', claim, ask: true })).toEqual({
      type: 'career',
      claim,
      ask: true,
    });
    expect(parse({ type: 'career' })).toEqual({ type: 'career', claim: undefined, ask: false });
    expect(parse({ type: 'status' })).toBeUndefined();
    expect(parse({ type: 'career', claim: null })).toBeUndefined();
    expect(parse({ type: 'career', claim: { ...claim, player: 'x' } })).toBeUndefined();
    expect(parse({ type: 'career', claim: { ...claim, proof: 'x' } })).toBeUndefined();
  });
});
