import type { DnaHashB64 } from '@holochain/client';
import { RELAY_SERVICE, type RelayIceServer } from '@theweave/api';

const RELAY_TIMEOUT_MS = 3000;

/** Tell a member the address under which others can reach it. No audio goes through them. */
export const STUN_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'stun:stun.services.mozilla.com:3478' },
];

type ServiceCall = (service: string, op: string, args?: unknown) => Promise<unknown>;

/** The relays of the group that the person has switched on. Empty if there is none. */
async function groupRelays(callService: ServiceCall, groupId: DnaHashB64): Promise<RTCIceServer[]> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const reply = await Promise.race([
      callService(RELAY_SERVICE, 'ice-servers', { groupId }),
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), RELAY_TIMEOUT_MS);
      }),
    ]);
    const relays = (reply as { iceServers?: RelayIceServer[] } | undefined)?.iceServers;
    return Array.isArray(relays) ? relays : [];
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

/**
 * How to connect to the other members. If the group has a relay and the person has
 * switched it on, it carries the audio where a direct connection is blocked. Without
 * one, voice still works on most networks.
 *
 * With `hideAddress`, all audio goes through the relay, because members learn each
 * other's IP address from a direct connection. Undefined if there is no relay then.
 */
export async function voiceConnection(
  callService: ServiceCall,
  groupId: DnaHashB64,
  hideAddress: boolean,
): Promise<RTCConfiguration | undefined> {
  const relays = await groupRelays(callService, groupId);
  if (!hideAddress) return { iceServers: [...STUN_SERVERS, ...relays] };
  return relays.length > 0 ? { iceServers: relays, iceTransportPolicy: 'relay' } : undefined;
}
