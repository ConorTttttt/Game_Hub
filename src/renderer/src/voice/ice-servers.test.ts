import { describe, expect, it, vi } from 'vitest';
import { STUN_SERVERS, voiceConnection } from './ice-servers.js';

describe('voiceConnection', () => {
  const turn = { urls: 'turn:t.example.org', username: 'u', credential: 'c' };
  const withRelay = vi.fn(async () => ({ iceServers: [turn], expiresAt: 1 }));
  const without = async () => {
    throw new Error('Unknown relay');
  };

  it("adds the group's relay", async () => {
    expect(await voiceConnection(withRelay, 'group', false)).toEqual({
      iceServers: [...STUN_SERVERS, turn],
    });
    expect(withRelay).toHaveBeenCalledWith('relay', 'ice-servers', { groupId: 'group' });
  });

  it('goes on without a relay when there is none or it does not answer', async () => {
    const direct = { iceServers: STUN_SERVERS };
    expect(await voiceConnection(without, 'group', false)).toEqual(direct);
    vi.useFakeTimers();
    const slow = voiceConnection(() => new Promise(() => {}), 'group', false);
    await vi.runAllTimersAsync();
    expect(await slow).toEqual(direct);
    vi.useRealTimers();
  });

  it('never connects directly when my address is to stay hidden', async () => {
    expect(await voiceConnection(withRelay, 'group', true)).toEqual({
      iceServers: [turn],
      iceTransportPolicy: 'relay',
    });
    expect(await voiceConnection(without, 'group', true)).toBeUndefined();
  });
});
