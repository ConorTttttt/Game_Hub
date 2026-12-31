import { describe, expect, it, vi } from 'vitest';

import type { HandlerContext } from '../services/types';
import { createLivestreamHost } from './livestreamHost';

const AGENT = `uhCAk${'a'.repeat(48)}`;
const STREAM = '0'.repeat(32);
const KEY = 'f'.repeat(64);
const ctx = { callId: 'call', origin: { senderId: 7 } } as HandlerContext;

function setUp() {
  const deps = {
    relayUrls: () => ['https://relay.example/'],
    allowLoopback: false,
    open: vi.fn(async () => ({ id: KEY, address: 'ip:192.0.2.1:4000' })),
    deliverPort: vi.fn(),
    request: vi.fn(async () => undefined),
    close: vi.fn(async () => undefined),
  };
  const host = createLivestreamHost(deps);
  const call = async (op: string, args: Record<string, unknown>) =>
    host.handle(op, host.ops[op].parse!(args), ctx);
  return { deps, host, call };
}

describe('livestream host', () => {
  it('is for the window of the hub alone', () => {
    const { host } = setUp();
    for (const op of Object.values(host.ops)) expect(op.callers).toEqual(['moss']);
  });

  it('opens each session under a number of its own and hands over its port', async () => {
    const { deps, call } = setUp();
    const a = (await call('publish', { agent: AGENT, stream: STREAM })) as { sessionId: string };
    const b = (await call('watch', { agent: AGENT, stream: STREAM })) as { sessionId: string };
    expect(a.sessionId).not.toBe(b.sessionId);
    expect(deps.deliverPort).toHaveBeenCalledWith(Number(a.sessionId), 7, 'call');
  });

  it('closes a session whose window is gone', async () => {
    const { deps, call } = setUp();
    deps.deliverPort.mockImplementation(() => {
      throw new Error('The window is gone');
    });
    await expect(call('publish', { agent: AGENT, stream: STREAM })).rejects.toThrow(/gone/);
    expect(deps.close).toHaveBeenCalledOnce();
  });

  it('connects only to a player or the relay of the hub', async () => {
    const { deps, call } = setUp();
    const args = { sessionId: '1', agent: AGENT, key: KEY };
    for (const address of [
      'ip:127.0.0.1:4000',
      'ip:169.254.169.254:4000',
      'relay:https://x.example/',
    ]) {
      await expect(call('connect', { ...args, address })).rejects.toThrow(/not allowed/);
    }
    await call('connect', { ...args, address: 'relay:https://relay.example/ ip:192.0.2.1:4000' });
    expect(deps.request).toHaveBeenCalledOnce();
  });

  it('refuses arguments of another form', async () => {
    const { call } = setUp();
    await expect(call('publish', { agent: AGENT, stream: '../x' })).rejects.toThrow('Bad stream');
    await expect(call('admit', { sessionId: '1', agent: AGENT, key: 'x' })).rejects.toThrow(
      'Bad key',
    );
  });
});
