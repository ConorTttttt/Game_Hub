import { get } from '@holochain-open-dev/stores';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { LivestreamStore, type LivestreamDeps } from './livestream-store';
import { VIDEO_KIND } from './packet';

const GROUP = 'party';
const GAME = 'game';

class Port {
  onmessage: ((e: MessageEvent) => void) | null = null;
  readonly sent: unknown[] = [];
  closed = false;
  postMessage(data: unknown): void {
    this.sent.push(data);
  }
  close(): void {
    this.closed = true;
  }
  emit(data: unknown): void {
    this.onmessage?.({ data } as MessageEvent);
  }
}

const settle = () => vi.advanceTimersByTimeAsync(0);
const keyOf = (agent: string) => Buffer.from(agent).toString('hex').padEnd(64, '0');

/** A party whose hubs share one clock and pass signals to each other at once. */
class Party {
  readonly hubs = new Map<string, Hub>();
  join(name: string): Hub {
    const hub = new Hub(name, this);
    this.hubs.set(name, hub);
    return hub;
  }
}

class Hub {
  readonly ports: Port[] = [];
  readonly calls: Array<[string, Record<string, string>]> = [];
  readonly capture = { codec: 'vp8' as const, takeSecrets: vi.fn(), stop: vi.fn() };
  readonly player = { take: vi.fn(), close: vi.fn() };
  readonly ended = vi.fn();
  reachable = true;
  gameOpen = true;
  onPacket!: (packet: Uint8Array) => void;
  onFirstPicture!: () => void;
  readonly store: LivestreamStore;

  constructor(
    readonly name: string,
    party: Party,
  ) {
    const deps: LivestreamDeps = {
      myPubKey: async () => name,
      send: async (group, content, to) => {
        for (const agent of to) {
          const hub = party.hubs.get(agent);
          if (hub?.reachable) hub.store.receive(group, name, content);
        }
      },
      onlinePeers: () => [...party.hubs.keys()].filter((other) => other !== name),
      openSession: async () => {
        const port = new Port();
        this.ports.push(port);
        const endpoint = { id: keyOf(name), address: 'ip:192.0.2.1:4000' };
        return { sessionId: String(this.ports.length), endpoint, port };
      },
      call: async (op, args) => void this.calls.push([op, args]),
      capture: async (_id, onPacket) => {
        this.onPacket = onPacket;
        return this.capture;
      },
      tellGame: () => this.gameOpen,
      createPlayer: (_codec, onFirstPicture) => {
        this.onFirstPicture = onFirstPicture;
        return this.player;
      },
      onMyStreamEnded: this.ended,
      newId: () => '0'.repeat(32),
      now: () => Date.now(),
    };
    this.store = new LivestreamStore(deps);
  }

  get state() {
    return get(this.store.state);
  }
  ops(op: string) {
    return this.calls.filter(([o]) => o === op).map(([, args]) => args);
  }
}

describe('LivestreamStore', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  const party = async (...viewers: string[]): Promise<[Hub, ...Hub[]]> => {
    const all = new Party();
    const streamer = all.join('ada');
    const others = viewers.map((name) => all.join(name));
    await streamer.store.goLive(GROUP, GAME, 'Salvo');
    await settle();
    return [streamer, ...others];
  };

  it('tells the party, admits the MoQ key of a viewer and plays the video', async () => {
    const [ada, bo] = await party('bo');
    expect(bo.state.streams[GROUP]).toMatchObject([{ agent: 'ada', game: 'Salvo', full: false }]);
    await bo.store.watch(GROUP, 'ada');
    await settle();
    expect(ada.ops('admit')).toEqual([{ sessionId: '1', agent: 'bo', key: keyOf('bo') }]);
    expect(bo.ops('connect')).toMatchObject([{ agent: 'ada', key: keyOf('ada') }]);
    expect(bo.state.watching?.phase).toBe('connecting');

    const packet = new Uint8Array([1]);
    ada.onPacket(packet);
    expect(ada.ports[0].sent).toEqual([[VIDEO_KIND, packet]]);
    bo.ports[0].emit([VIDEO_KIND, packet]);
    expect(bo.player.take).toHaveBeenCalledWith(packet);
    bo.onFirstPicture();
    expect(bo.state.watching?.phase).toBe('playing');
  });

  it('refuses a fourth viewer until one has left', async () => {
    const [ada, ...viewers] = await party('b1', 'b2', 'b3', 'b4');
    for (const v of viewers) await v.store.watch(GROUP, 'ada');
    await settle();
    expect(ada.ops('admit')).toHaveLength(3);
    expect(viewers[3].state.watching).toMatchObject({ phase: 'ended', ending: 'full' });

    const connected = (...agents: string[]) =>
      ada.ports[0].emit({ event: 'viewers', viewers: agents.map((agent) => ({ agent })) });
    connected('b1', 'b2', 'b3');
    expect(ada.state.mine?.viewers).toHaveLength(3);
    connected('b1', 'b2');
    await viewers[3].store.watch(GROUP, 'ada');
    await settle();
    expect(viewers[3].state.watching?.phase).toBe('connecting');
  });

  it('frees the place of a viewer who never connects', async () => {
    const [ada, bo] = await party('bo');
    await bo.store.watch(GROUP, 'ada');
    await vi.advanceTimersByTimeAsync(31_000);
    ada.ports[0].emit({ event: 'viewers', viewers: [] });
    expect(ada.ops('evict')).toEqual([{ sessionId: '1', agent: 'bo' }]);
  });

  it('asks again when a signal is lost, and gives up in the end', async () => {
    const [ada, bo] = await party('bo');
    ada.reachable = false;
    await bo.store.watch(GROUP, 'ada');
    await vi.advanceTimersByTimeAsync(3000);
    ada.reachable = true;
    await vi.advanceTimersByTimeAsync(3000);
    expect(bo.state.watching?.phase).toBe('connecting');

    ada.reachable = false;
    await bo.store.watch(GROUP, 'ada');
    await vi.advanceTimersByTimeAsync(22_000);
    expect(bo.state.watching).toMatchObject({ phase: 'ended', ending: 'no-answer' });
  });

  it('ends for everyone when the streamer stops or closes the game', async () => {
    const [ada, bo] = await party('bo');
    await bo.store.watch(GROUP, 'ada');
    await settle();
    ada.gameOpen = false;
    await vi.advanceTimersByTimeAsync(1000);
    expect(ada.ended).toHaveBeenCalledOnce();
    expect(ada.capture.stop).toHaveBeenCalled();
    expect(ada.ports[0].closed).toBe(true);
    expect(ada.state.mine).toBeUndefined();
    expect(bo.state.streams[GROUP]).toEqual([]);
    expect(bo.state.watching).toMatchObject({ phase: 'ended', ending: 'over' });
    expect(bo.player.close).toHaveBeenCalled();
  });

  it('says that the stream is over when the connection closes before the goodbye', async () => {
    const [ada, bo] = await party('bo');
    await bo.store.watch(GROUP, 'ada');
    await settle();
    bo.ports[0].emit({ event: 'state', state: 'closed' });
    expect(bo.state.watching).toMatchObject({ phase: 'ended', ending: 'lost' });
    ada.store.stopLive();
    await settle();
    expect(bo.state.watching).toMatchObject({ phase: 'ended', ending: 'over' });
  });

  it('forgets a stream that is no longer announced', async () => {
    const [ada, bo] = await party('bo');
    bo.reachable = false;
    expect(ada.state.mine).toBeDefined();
    await vi.advanceTimersByTimeAsync(13_000);
    expect(bo.state.streams[GROUP]).toEqual([]);
  });

  it('cuts off a member whom I block', async () => {
    const [ada, bo] = await party('bo');
    await bo.store.watch(GROUP, 'ada');
    await settle();
    ada.store.forgetMember('bo');
    expect(ada.ops('evict')).toHaveLength(1);
    bo.store.forgetMember('ada');
    expect(bo.state.watching).toBeUndefined();
  });

  it('believes only the streamer about the stream that I watch', async () => {
    const [ada, bo, eve] = await party('bo', 'eve');
    ada.reachable = false;
    await bo.store.watch(GROUP, 'ada');
    const stream = '0'.repeat(32);
    const admit = { type: 'admit', stream, key: keyOf('eve'), address: 'ip:192.0.2.9:4000' };
    bo.store.receive(GROUP, eve.name, JSON.stringify(admit));
    bo.store.receive(GROUP, eve.name, JSON.stringify({ type: 'end', stream }));
    expect(bo.ops('connect')).toEqual([]);
    expect(bo.state.watching?.phase).toBe('asking');
  });

  it('takes the hidden areas only from the game that is streamed', async () => {
    const [ada] = await party();
    ada.store.takeSecrets('another game', []);
    expect(ada.capture.takeSecrets).not.toHaveBeenCalled();
    ada.store.takeSecrets(GAME, []);
    expect(ada.capture.takeSecrets).toHaveBeenCalledOnce();
  });
});
