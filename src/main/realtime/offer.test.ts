import { generateKeyPairSync, sign as edSign } from 'node:crypto';

import { encodeHashToBase64 } from '@holochain/client';
import { describe, expect, it } from 'vitest';

import { encodeOffer, matchScope, verifyOffer, type Offer, type OfferPolicy } from './offer';

function player() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const raw = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32);
  const agent = encodeHashToBase64(
    new Uint8Array([0x84, 0x20, 0x24, ...raw, 0, 0, 0, 0]),
  );
  return { agent, sign: async (d: Uint8Array) => new Uint8Array(edSign(null, d, privateKey)) };
}

const NOW = 1_800_000_000_000;
const alice = player();
const bob = player();
const ID = 'ab'.repeat(32);

const offerOf = (over: Partial<Offer> = {}, address = 'ip:203.0.113.5:50000'): Offer => ({
  v: 1,
  dna: 'dna1',
  match: 'm1',
  agent: alice.agent,
  endpoint: { id: ID, address },
  expiresAt: NOW + 60_000,
  ...over,
});
const policy: OfferPolicy = {
  dna: 'dna1',
  match: 'm1',
  self: bob.agent,
  relayUrls: ['https://relay.example./'],
  allowLoopback: false,
  now: NOW,
};
const check = async (offer: Offer, over: Partial<OfferPolicy> = {}, signer = alice) =>
  verifyOffer(await encodeOffer(offer, signer.sign), { ...policy, ...over });

describe('offers', () => {
  it('accepts an offer that the named player signed', async () => {
    const offer = offerOf({}, 'relay:https://relay.example./ ip:203.0.113.5:50000');
    await expect(check(offer)).resolves.toEqual(offer);
  });

  it('refuses an offer that someone else signed or changed', async () => {
    await expect(check(offerOf(), {}, bob)).rejects.toThrow(/not signed/);
    const [, signature] = (await encodeOffer(offerOf(), alice.sign)).split('.');
    const changed = Buffer.from(JSON.stringify(offerOf({ match: 'm2' }))).toString('base64url');
    expect(() => verifyOffer(`${changed}.${signature}`, policy)).toThrow(/not signed/);
  });

  it.each([
    [{ dna: 'dna2' }, /another game/],
    [{ match: 'm2' }, /another match/],
    [{ self: alice.agent }, /your own/],
    [{ now: NOW + 10 * 60_000 }, /expired/],
    [{ now: NOW - 60 * 60_000 }, /too long/],
  ])('refuses an offer that does not fit %o', async (over, message) => {
    await expect(check(offerOf(), over)).rejects.toThrow(message);
  });

  it.each([
    'relay:https://evil.example/',
    'ip:127.0.0.1:50000',
    'ip:169.254.169.254:50000',
    'ip:224.0.0.1:50000',
    'ip:255.255.255.255:50000',
    'ip:0.0.0.0:50000',
    'ip:[::ffff:127.0.0.1]:50000',
    'ip:[ff02::1]:50000',
    'ip:192.168.1.1:80',
    'ip:example.com:50000',
    '',
  ])('refuses the address %s', async (address) => {
    await expect(check(offerOf({}, address))).rejects.toThrow(/address/);
  });

  it('accepts home network addresses, and loopback in development only', async () => {
    await check(offerOf({}, 'ip:192.168.1.20:50000 ip:[2001:db8::5]:50000'));
    await check(offerOf({}, 'ip:127.0.0.1:50000'), { allowLoopback: true });
  });

  it('refuses text that is no offer', () => {
    for (const text of ['', 'x', 'a.b.c', 'bm9wZQ.AAAA', 'x'.repeat(5000)]) {
      expect(() => verifyOffer(text, policy)).toThrow();
    }
  });

  it('gives each game and match its own scope', () => {
    const scopes = [matchScope('d1', 'm'), matchScope('d2', 'm'), matchScope('d1', 'n')];
    expect(new Set(scopes).size).toBe(3);
    expect(scopes[0]).toMatch(/^[0-9a-f]{32}$/);
  });
});
