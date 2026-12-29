import { describe, expect, it, vi } from 'vitest';
import { STUN_SERVERS, voiceIceServers } from './ice-servers.js';

describe('voiceIceServers', () => {
  it("adds the group's relay", async () => {
    const turn = { urls: 'turn:t.example.org', username: 'u', credential: 'c' };
    const call = vi.fn(async () => ({ iceServers: [turn], expiresAt: 1 }));
    expect(await voiceIceServers(call, 'group')).toEqual([...STUN_SERVERS, turn]);
    expect(call).toHaveBeenCalledWith('relay', 'ice-servers', { groupId: 'group' });
  });

  it('goes on without a relay when there is none or it does not answer', async () => {
    const none = async () => {
      throw new Error('Unknown relay');
    };
    expect(await voiceIceServers(none, 'group')).toEqual(STUN_SERVERS);
    vi.useFakeTimers();
    const slow = voiceIceServers(() => new Promise(() => {}), 'group');
    await vi.runAllTimersAsync();
    expect(await slow).toEqual(STUN_SERVERS);
    vi.useRealTimers();
  });
});
