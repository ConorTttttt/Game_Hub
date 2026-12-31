// The offer binds a player's AgentPubKey to a MoQ endpoint key. The hub signs
// it with the key the player has in the game's own DNA. The game carries it to
// the other player as opaque text; the other player's hub checks it before it
// lets the game connect.

import { createHash, createPublicKey, verify } from 'node:crypto';
import { isIP } from 'node:net';

import { decodeHashFromBase64 } from '@holochain/client';

import type { HelperAddress } from './helperProcess';

export const OFFER_LIFETIME_MS = 10 * 60_000;
/** Clocks of two home computers can differ by this much. */
const CLOCK_SKEW_MS = 2 * 60_000;
const MAX_OFFER_LENGTH = 4096;
/** Keeps the signature from being valid for anything else the key signs. */
const SIGNING_DOMAIN = 'game-hub/realtime-offer/v1\0';
/** The DER header of an Ed25519 public key. */
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

export interface Offer {
  v: 1;
  /** The DNA of the game, base64. */
  dna: string;
  match: string;
  /** AgentPubKey, base64. */
  agent: string;
  endpoint: HelperAddress;
  expiresAt: number;
}

export interface AddressPolicy {
  /** The relays this hub uses; an address may name no other. */
  relayUrls: string[];
  /** Two hubs on one machine, for development and tests. */
  allowLoopback: boolean;
}

export interface OfferPolicy extends AddressPolicy {
  dna: string;
  match: string;
  self: string;
  now: number;
}

export type Sign = (digest: Uint8Array) => Promise<Uint8Array>;

export async function encodeOffer(offer: Offer, sign: Sign): Promise<string> {
  const payload = Buffer.from(JSON.stringify(offer)).toString('base64url');
  return `${payload}.${Buffer.from(await sign(digestOf(payload))).toString('base64url')}`;
}

/** The offer, once its signature, game, match, age and addresses are all acceptable. */
export function verifyOffer(text: string, policy: OfferPolicy): Offer {
  if (text.length > MAX_OFFER_LENGTH) throw new Error('The offer is too long');
  const [payload, signature, extra] = text.split('.');
  if (!payload || !signature || extra !== undefined) throw new Error('The offer is malformed');
  const offer = parseOffer(payload);
  if (!signedBy(offer.agent, payload, signature)) {
    throw new Error('The offer is not signed by the player it names');
  }
  if (offer.dna !== policy.dna) throw new Error('The offer is for another game');
  if (offer.match !== policy.match) throw new Error('The offer is for another match');
  if (offer.agent === policy.self) throw new Error('The offer is your own');
  if (offer.expiresAt + CLOCK_SKEW_MS < policy.now) throw new Error('The offer has expired');
  if (offer.expiresAt > policy.now + OFFER_LIFETIME_MS + CLOCK_SKEW_MS) {
    throw new Error('The offer lasts too long');
  }
  return {
    ...offer,
    endpoint: { ...offer.endpoint, address: checkAddress(offer.endpoint.address, policy) },
  };
}

/** The name of the match on the wire. Different games never share one. */
export function matchScope(dna: string, match: string): string {
  return createHash('sha256').update(`${dna}\0${match}`).digest('hex').slice(0, 32);
}

function digestOf(payload: string): Buffer {
  return createHash('sha256').update(SIGNING_DOMAIN).update(payload).digest();
}

function signedBy(agent: string, payload: string, signature: string): boolean {
  // An AgentPubKey is a 3-byte prefix, the 32-byte Ed25519 key, and 4 location bytes.
  const raw = decodeHashFromBase64(agent).slice(3, 35);
  const key = createPublicKey({
    key: Buffer.concat([ED25519_SPKI_PREFIX, raw]),
    format: 'der',
    type: 'spki',
  });
  return verify(null, digestOf(payload), key, Buffer.from(signature, 'base64url'));
}

function parseOffer(payload: string): Offer {
  const o = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Partial<Offer>;
  const strings = [o.dna, o.match, o.agent, o.endpoint?.id, o.endpoint?.address];
  if (
    o.v !== 1 ||
    typeof o.expiresAt !== 'number' ||
    strings.some((s) => typeof s !== 'string') ||
    !/^[0-9a-f]{64}$/.test(o.endpoint!.id)
  ) {
    throw new Error('The offer is malformed');
  }
  return o as Offer;
}

/** Refuses an address that would send packets somewhere other than a player or the hub's relay. */
export function checkAddress(address: string, policy: AddressPolicy): string {
  const relays = new Set(policy.relayUrls.map(normalizeUrl));
  const tokens = address.split(' ').filter((t) => t !== '');
  for (const token of tokens) {
    const colon = token.indexOf(':');
    const [kind, value] = [token.slice(0, colon), token.slice(colon + 1)];
    const ok =
      kind === 'relay'
        ? relays.has(normalizeUrl(value))
        : kind === 'ip' && isPlayerAddress(value, policy.allowLoopback);
    if (!ok) throw new Error(`The offer names an address that is not allowed: ${token}`);
  }
  if (tokens.length === 0) throw new Error('The offer has no address');
  return tokens.join(' ');
}

function normalizeUrl(url: string): string {
  return URL.canParse(url) ? new URL(url).href : url;
}

function isPlayerAddress(socketAddress: string, allowLoopback: boolean): boolean {
  const match = /^(?:\[([0-9a-f:.]+)\]|([0-9.]+)):(\d+)$/i.exec(socketAddress);
  if (!match) return false;
  const ip = match[1] ?? match[2];
  const port = Number(match[3]);
  if (isIP(ip) === 0 || port < 1024 || port > 65535) return false;
  const loopback = ip.startsWith('127.') || ip === '::1';
  if (loopback) return allowLoopback;
  // Unspecified, link-local (cloud metadata lives there), multicast, broadcast, mapped IPv4.
  return !/^(0\.|169\.254\.|22[4-9]\.|23\d\.|24\d\.|25[0-5]\.|::$|::ffff:|ff)/i.test(ip);
}
