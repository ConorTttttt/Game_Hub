import { generateKeyPairSync, sign as edSign } from 'node:crypto';

import { encodeHashToBase64 } from '@holochain/client';
import { describe, expect, it, vi } from 'vitest';

import type { HandlerContext, ServiceCaller } from '../services/types';
import { createRealtimeServiceHost, type GameIdentity, type RealtimeHostDeps } from './serviceHost';

function identity(dna: string): GameIdentity {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const raw = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32);
  return {
    dna,
    agent: encodeHashToBase64(new Uint8Array([0x84, 0x20, 0x24, ...raw, 0, 0, 0, 0])),
    sign: async (d) => new Uint8Array(edSign(null, d, privateKey)),
  };
}

function hub(me: GameIdentity, over: Partial<RealtimeHostDeps> = {}) {
  const deps: RealtimeHostDeps = {
    identityOf: vi.fn(async () => me),
    isPlayerOf: vi.fn(async () => true),
    relayUrls: () => ['https://relay.example/'],
    hideAddress: () => false,
    allowLoopback: false,
    open: vi.fn(async () => ({ id: 'cd'.repeat(32), address: 'ip:203.0.113.9:40000' })),
    deliverPort: vi.fn(),
    connect: vi.fn(async () => undefined),
    close: vi.fn(async () => undefined),
    now: () => 1000,
    ...over,
  };
  const host = createRealtimeServiceHost(deps);
  const caller: ServiceCaller = { kind: 'applet', appletId: 'app', name: 'Ironhold' };
  const ctx = {
    origin: { caller, senderId: 7, frameKey: 'f' },
    callId: 'call1',
  } as unknown as HandlerContext;
  const call = (op: string, args: unknown) => host.handle(op, host.ops[op].parse!(args), ctx);
  return { deps, call, host };
}

type Opened = { sessionId: string; offer: string; agent: string };

describe('realtime service', () => {
  it('connects two players who exchange offers', async () => {
    const [a, b] = [hub(identity('dna1')), hub(identity('dna1'))];
    const openA = (await a.call('open', { match: 'm1' })) as Opened;
    const openB = (await b.call('open', { match: 'm1' })) as Opened;
    expect(a.deps.deliverPort).toHaveBeenCalledWith(1, 7, 'call1');
    const args = { sessionId: openA.sessionId, offer: openB.offer };
    await expect(a.call('connect', args)).resolves.toEqual({ agent: openB.agent });
    expect(a.deps.isPlayerOf).toHaveBeenCalledWith('dna1', openB.agent);
    expect(a.deps.connect).toHaveBeenCalledWith(1, {
      peer: {
        agent: openB.agent,
        endpoint: { id: 'cd'.repeat(32), address: 'ip:203.0.113.9:40000' },
      },
    });
  });

  it("refuses a player of another game, or one the game's network does not know", async () => {
    const a = hub(identity('dna1'), { isPlayerOf: async () => false });
    const { sessionId } = (await a.call('open', { match: 'm1' })) as Opened;
    for (const [dna, message] of [
      ['dna2', /another game/],
      ['dna1', /not in this game/],
    ] as const) {
      const other = (await hub(identity(dna)).call('open', { match: 'm1' })) as Opened;
      await expect(a.call('connect', { sessionId, offer: other.offer })).rejects.toThrow(message);
    }
    expect(a.deps.connect).not.toHaveBeenCalled();
  });

  it('connects through the relay only while I hide my address, whatever the game asks', async () => {
    let hide = true;
    const me = hub(identity('dna1'), { hideAddress: () => hide });
    await me.call('open', { match: 'm1', relayOnly: false });
    expect(me.deps.open).toHaveBeenLastCalledWith(1, expect.objectContaining({ relayOnly: true }));
    hide = false;
    await me.call('open', { match: 'm1' });
    expect(me.deps.open).toHaveBeenLastCalledWith(2, expect.objectContaining({ relayOnly: false }));
    await me.call('open', { match: 'm1', relayOnly: true });
    expect(me.deps.open).toHaveBeenLastCalledWith(3, expect.objectContaining({ relayOnly: true }));
  });

  it('leaves no session behind when the start fails', async () => {
    const a = hub(identity('dna1'), {
      deliverPort: () => {
        throw new Error('The window is gone');
      },
    });
    await expect(a.call('open', { match: 'm1' })).rejects.toThrow(/window is gone/);
    expect(a.deps.close).toHaveBeenCalledWith(1, expect.any(String));
  });

  it('closes a session once', async () => {
    const a = hub(identity('dna1'));
    const { sessionId } = (await a.call('open', { match: 'm1' })) as Opened;
    await a.host.closeSession!(sessionId, 'revoked');
    await a.host.closeSession!(sessionId, 'revoked');
    expect(a.deps.close).toHaveBeenCalledTimes(1);
  });

  it('never lets a game name an address', () => {
    const { host } = hub(identity('dna1'));
    const parsed = host.ops.open.parse!({ match: 'm1', address: 'ip:1.2.3.4:5', relayUrl: 'x' });
    expect(parsed).toEqual({ match: 'm1', relayOnly: false });
    expect(() => host.ops.open.parse!({ match: 'has space' })).toThrow();
  });
});
