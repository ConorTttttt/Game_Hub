import type { DnaHashB64 } from '@holochain/client';
import { RELAY_SERVICE, type RelayIceServer } from '@theweave/api';

const RELAY_TIMEOUT_MS = 3000;

/** Tell a member the address under which others can reach it. No audio goes through them. */
export const STUN_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'stun:stun.services.mozilla.com:3478' },
];

type ServiceCall = (service: string, op: string, args?: unknown) => Promise<unknown>;

/**
 * The servers that help members to connect. If the group has a relay and the
 * person has switched it on, it carries the audio where a direct connection is
 * blocked. Without one, voice still works on most networks.
 */
export async function voiceIceServers(
  callService: ServiceCall,
  groupId: DnaHashB64,
): Promise<RTCIceServer[]> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const reply = await Promise.race([
      callService(RELAY_SERVICE, 'ice-servers', { groupId }),
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), RELAY_TIMEOUT_MS);
      }),
    ]);
    const relay = (reply as { iceServers?: RelayIceServer[] } | undefined)?.iceServers;
    return Array.isArray(relay) ? [...STUN_SERVERS, ...relay] : STUN_SERVERS;
  } catch {
    return STUN_SERVERS;
  } finally {
    clearTimeout(timer);
  }
}
