import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  GONE_AFTER_MS,
  HERE_INTERVAL_MS,
  MAX_IN_VOICE,
  REDIAL_AFTER_MS,
  VoiceRoom,
  type VoiceCall,
} from './voice-room.js';
import type { VoiceSignal } from './voice-signal.js';

class FakeCall implements VoiceCall {
  connected = false;
  closed = false;
  offer = async () => 'offer-sdp';
  answer = async (sdp: string) => {
    expect(sdp).toBe('offer-sdp');
    this.connected = true;
    return 'answer-sdp';
  };
  accept = async (sdp: string) => {
    expect(sdp).toBe('answer-sdp');
    this.connected = true;
  };
  isConnected = () => this.connected && !this.closed;
  close = () => {
    this.closed = true;
  };
}

let now: number;
let ids: number;
/** Decides which signals are lost. */
let lose: (from: string, to: string, signal: VoiceSignal) => boolean;
let nodes: Record<string, { room: VoiceRoom; calls: Array<{ peer: string; call: FakeCall }> }>;

function addNode(me: string) {
  const calls: Array<{ peer: string; call: FakeCall }> = [];
  const room = new VoiceRoom({
    me,
    send: (signal, to) => {
      for (const peer of to) {
        if (!lose(me, peer, signal)) void nodes[peer]?.room.receive(me, signal);
      }
    },
    onlinePeers: () => Object.keys(nodes).filter((n) => n !== me),
    createCall: (peer) => {
      const call = new FakeCall();
      calls.push({ peer, call });
      return call;
    },
    onChange: () => {},
    now: () => now,
    newId: () => `id${ids++}`,
  });
  nodes[me] = { room, calls };
  return nodes[me];
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
async function pass(ms: number) {
  for (let t = 0; t < ms; t += 1000) {
    now += 1000;
    for (const { room } of Object.values(nodes)) room.tick();
    await settle();
  }
}

beforeEach(() => {
  now = 1_000_000;
  ids = 0;
  nodes = {};
  lose = () => false;
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('VoiceRoom', () => {
  it('connects everyone with everyone, one call per pair', async () => {
    const [a, b, c] = ['a', 'b', 'c'].map(addNode);
    // The order of joining must not matter for who places the call.
    for (const n of [c, a, b]) {
      n.room.join();
      await settle();
    }
    await pass(HERE_INTERVAL_MS);
    expect(a.room.isConnected('b') && a.room.isConnected('c')).toBe(true);
    expect(b.room.isConnected('a') && b.room.isConnected('c')).toBe(true);
    expect(c.room.isConnected('a') && c.room.isConnected('b')).toBe(true);
    expect([a, b, c].map((n) => n.calls.length)).toEqual([2, 2, 2]);
  });

  it('shows who is in voice to a member who is not, without a call', async () => {
    const [a, b] = ['a', 'b'].map(addNode);
    b.room.join();
    await settle();
    expect(a.room.members()).toEqual(['b']);
    expect(a.room.joined).toBe(false);
    expect(a.calls).toEqual([]);
  });

  it('shows who is in voice to a member who comes online later', async () => {
    const b = addNode('b');
    b.room.join();
    const a = addNode('a');
    await pass(HERE_INTERVAL_MS);
    expect(a.room.members()).toEqual(['b']);
  });

  it('ends the calls when a member leaves', async () => {
    const [a, b] = ['a', 'b'].map(addNode);
    a.room.join();
    b.room.join();
    await pass(HERE_INTERVAL_MS);
    b.room.leave();
    await settle();
    expect(a.room.members()).toEqual([]);
    expect([...a.calls, ...b.calls].every(({ call }) => call.closed)).toBe(true);
  });

  it('calls again after a member joined again, also when the goodbye was lost', async () => {
    const [a, b] = ['a', 'b'].map(addNode);
    a.room.join();
    b.room.join();
    await pass(HERE_INTERVAL_MS);
    lose = (_from, _to, signal) => signal.type === 'bye';
    b.room.leave();
    b.room.join();
    await pass(HERE_INTERVAL_MS);
    expect(a.calls[0].call.closed).toBe(true);
    expect(a.room.isConnected('b') && b.room.isConnected('a')).toBe(true);
  });

  it.each(['offer', 'answer'] as const)(
    'places the call again when the %s was lost',
    async (type) => {
      const [a, b] = ['a', 'b'].map(addNode);
      let lost = 0;
      lose = (_from, _to, signal) => signal.type === type && lost++ === 0;
      a.room.join();
      b.room.join();
      await pass(REDIAL_AFTER_MS + 2000);
      expect(a.room.isConnected('b') && b.room.isConnected('a')).toBe(true);
      expect(a.calls).toHaveLength(2);
    },
  );

  it('places a call again that dropped', async () => {
    const [a, b] = ['a', 'b'].map(addNode);
    a.room.join();
    b.room.join();
    await pass(HERE_INTERVAL_MS);
    a.calls[0].call.connected = false;
    await pass(REDIAL_AFTER_MS + 2000);
    expect(a.calls).toHaveLength(2);
    expect(a.room.isConnected('b')).toBe(true);
  });

  it('forgets a member that vanished, but not one whose audio still flows', async () => {
    const [a, b] = ['a', 'b'].map(addNode);
    a.room.join();
    b.room.join();
    await pass(HERE_INTERVAL_MS);
    lose = () => true;
    await pass(GONE_AFTER_MS + 2000);
    expect(a.room.members()).toEqual(['b']);
    a.calls[0].call.connected = false;
    await pass(1000);
    expect(a.room.members()).toEqual([]);
  });

  it('ignores a late answer and an offer for an earlier session', async () => {
    const [a, b] = ['a', 'b'].map(addNode);
    a.room.join();
    b.room.join();
    await pass(HERE_INTERVAL_MS);
    const accept = vi.spyOn(a.calls[0].call, 'accept');
    await a.room.receive('b', { type: 'answer', session: 'id1', to: 'id0', call: 'old', sdp: 'x' });
    expect(accept).not.toHaveBeenCalled();
    await b.room.receive('a', { type: 'offer', session: 'id0', to: 'old', call: 'new', sdp: 'x' });
    expect(b.calls).toHaveLength(1);
  });

  it('hangs up on a member who is removed', async () => {
    const [a, b] = ['a', 'b'].map(addNode);
    a.room.join();
    b.room.join();
    await pass(HERE_INTERVAL_MS);
    expect(a.room.isConnected('b')).toBe(true);
    lose = () => true;
    a.room.remove('b');
    await pass(2000);
    expect(a.calls[0].call.closed).toBe(true);
    expect(a.calls).toHaveLength(1);
    expect(a.room.members()).toEqual([]);
  });

  it('does not answer calls while not in voice', async () => {
    const b = addNode('b');
    await b.room.receive('a', {
      type: 'offer',
      session: 's',
      to: 'x',
      call: 'c',
      sdp: 'offer-sdp',
    });
    expect(b.calls).toEqual([]);
  });

  it('lets nobody join a full voice party', async () => {
    const members = Array.from({ length: MAX_IN_VOICE + 1 }, (_, i) => addNode(`n${i}`));
    for (const m of members.slice(0, MAX_IN_VOICE)) m.room.join();
    await settle();
    expect(members[MAX_IN_VOICE].room.isFull()).toBe(true);
    expect(() => members[MAX_IN_VOICE].room.join()).toThrow(/full/);
  });
});
