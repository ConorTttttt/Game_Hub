import { describe, expect, it } from 'vitest';

import { RealtimeChannel } from './realtime-channel';
import { createRealtimeApi } from './realtime';
import { fakeServiceTransport } from './services';

const nextTurn = () => new Promise((r) => setTimeout(r, 20));

function setup() {
  const { port1, port2 } = new MessageChannel();
  const transport = fakeServiceTransport({
    reply: ({ op }) =>
      op === 'open' ? { sessionId: '1', offer: 'mine', agent: 'uA' } : { agent: 'uB' },
    ports: ({ op }) => (op === 'open' ? [port1 as unknown as MessagePort] : []),
  });
  return { transport, host: port2, api: createRealtimeApi(transport) };
}

describe('realtime', () => {
  it('opens a session, connects it and carries packets on both lanes', async () => {
    const { transport, host, api } = setup();
    const session = await api.open({ match: 'm1' });
    expect(session.offer).toBe('mine');
    await expect(session.connect('theirs')).resolves.toEqual({ agent: 'uB' });
    expect(transport.calls.at(-1)).toMatchObject({
      op: 'connect',
      args: { sessionId: '1', offer: 'theirs' },
    });
    const channel = session.channel();
    const got: unknown[] = [];
    const sent: unknown[] = [];
    host.onmessage = (e) => sent.push(e.data);
    channel.on('message', (data, lane) => got.push([lane, data[0]]));
    channel.on('state', (state) => got.push(state));
    host.postMessage({ event: 'state', state: 'connected', reason: null });
    host.postMessage({ event: 'stats', rttMs: 12, path: 'direct', packetsSent: 5, packetsLost: 1 });
    host.postMessage([1, new Uint8Array([9])]);
    host.postMessage([2, new Uint8Array([8])]);
    channel.send(new Uint8Array([1]), 'unreliable');
    channel.send(new Uint8Array([2]), 'reliable');
    await nextTurn();
    expect(got).toEqual(['connected', ['unreliable', 9], ['reliable', 8]]);
    expect(sent).toEqual([
      [1, new Uint8Array([1])],
      [2, new Uint8Array([2])],
    ]);
    expect(channel.stats).toEqual({ rttMs: 12, path: 'direct', packetsSent: 5, packetsLost: 1 });
    host.close();
  });

  it('refuses a packet that is too large for its lane', () => {
    const { port1 } = new MessageChannel();
    const channel = new RealtimeChannel(port1 as unknown as MessagePort);
    expect(() => channel.send(new Uint8Array(1025), 'unreliable')).toThrow(RangeError);
    channel.send(new Uint8Array(1025), 'reliable');
    port1.close();
  });

  it('gives the port away once', async () => {
    const { host, api } = setup();
    const session = await api.open({ match: 'm1' });
    session.takePort();
    expect(() => session.channel()).toThrow();
    expect(() => session.takePort()).toThrow();
    host.close();
  });
});
