import type { PartyLink, PlayerId } from './party-link.js';
import { DEFAULT_ICE_SERVERS, PeerkitParty, type PeerkitPartyOptions } from './party.js';

const RELAY_TIMEOUT_MS = 3000;

/**
 * The parts of `WeaveClient` from `@theweave/api` that Peerkit needs, spelled
 * out so that a game can use any version of it.
 */
export interface WeaveForPeerkit {
  sendRemoteSignal(payload: Uint8Array, toAgents?: Uint8Array[]): Promise<void>;
  onRemoteSignal(callback: (payload: Uint8Array) => unknown): () => void;
  relay?: {
    available(): Promise<boolean>;
    iceServers(): Promise<{ iceServers: RTCIceServer[] }>;
  };
}

/** Signals of the party. `myPubKey` is this player's key in the party, not in the game's DNA. */
export function weaveLink(weave: WeaveForPeerkit, myPubKey: Uint8Array): PartyLink {
  return {
    me: toPlayerId(myPubKey),
    send: (data, to) => weave.sendRemoteSignal(data, to ? [toPubKey(to)] : undefined),
    onMessage: (listener) => weave.onRemoteSignal((payload) => listener(new Uint8Array(payload))),
  };
}

/** Joins the Peerkit network of the players in this party who have the game open. */
export function joinParty(
  weave: WeaveForPeerkit,
  myPubKey: Uint8Array,
  options: Omit<PeerkitPartyOptions, 'link'> = {},
): Promise<PeerkitParty> {
  return PeerkitParty.join({
    link: weaveLink(weave, myPubKey),
    iceServers: () => partyIceServers(weave.relay),
    ...options,
  });
}

/** With the party's relay, if it has one that the person allows this game to use. */
export async function partyIceServers(relay: WeaveForPeerkit['relay']): Promise<RTCIceServer[]> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), RELAY_TIMEOUT_MS);
  });
  const ask = async (): Promise<RTCIceServer[] | undefined> =>
    (await relay?.available()) ? (await relay!.iceServers()).iceServers : undefined;
  try {
    return [...DEFAULT_ICE_SERVERS, ...((await Promise.race([ask(), late])) ?? [])];
  } catch {
    return DEFAULT_ICE_SERVERS;
  } finally {
    clearTimeout(timer);
  }
}

/** The base64 form that the hub and Holochain use: `u`, then URL-safe base64. */
export function toPlayerId(pubKey: Uint8Array): PlayerId {
  const base64 = btoa(String.fromCharCode(...pubKey));
  return 'u' + base64.replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

export function toPubKey(player: PlayerId): Uint8Array {
  const base64 = player.slice(1).replaceAll('-', '+').replaceAll('_', '/');
  return Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
}
