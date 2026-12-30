import { encode } from '@msgpack/msgpack';
import { AgentKeyPair, decodeAgentId } from '@peerkit/peerkit';
import { describe, expect, it } from 'vitest';

import { agentBelongsTo, proveAgent } from '../src/identity.js';
import { decodeSignal, encodeSignal, type Signal } from '../src/signals.js';
import { DEFAULT_ICE_SERVERS } from '../src/party.js';
import { partyIceServers, toPlayerId, toPubKey } from '../src/weave.js';

describe('signals', () => {
  it('survive the trip', () => {
    const offer: Signal = { kind: 'offer', from: 'uA', id: '1', toPeer: 'p', sdp: 'v=0' };
    expect(decodeSignal(encodeSignal(offer))).toMatchObject(offer);
  });

  it('leave the other messages of a game alone', () => {
    const others = [
      new Uint8Array([0xc1]),
      encode('hello'),
      encode({ kind: 'hello', from: 'uA', peer: 'p', reply: true }),
      encode({ mark: 'peerkit-party/1', kind: 'toString', from: 'uA' }),
      encode({ mark: 'peerkit-party/1', kind: 'offer', from: 'uA', id: 1, toPeer: 'p', sdp: '' }),
    ];
    for (const other of others) expect(decodeSignal(other)).toBeUndefined();
  });
});

describe('the proof of a Peerkit agent key', () => {
  it('holds for its own player only', async () => {
    const store = { loadKey: async () => undefined, storeKey: async () => {} };
    const keys = await AgentKeyPair.load_or_create(store);
    const access = new Uint8Array([...decodeAgentId(keys.agentId()), ...proveAgent(keys, 'uAda')]);
    expect(agentBelongsTo(access, 'uAda')).toBe(true);
    expect(agentBelongsTo(access, 'uBo')).toBe(false);
    expect(agentBelongsTo(access.subarray(0, 32), 'uAda')).toBe(false);
  });
});

it('writes keys the way the hub does', () => {
  const key = Uint8Array.from({ length: 39 }, (_, i) => (i * 37) % 256);
  const id = toPlayerId(key);
  expect(id).toBe('u' + Buffer.from(key).toString('base64url'));
  expect(toPubKey(id)).toEqual(key);
});

describe('the servers that help to connect', () => {
  const turn = { urls: 'turn:relay.example' };
  const relay = (available: boolean) => ({
    available: async () => available,
    iceServers: async () => ({ iceServers: [turn] }),
  });

  it('include the relay of the party', async () => {
    expect(await partyIceServers(relay(true))).toEqual([...DEFAULT_ICE_SERVERS, turn]);
  });

  it('do without a relay that is missing, absent or refused', async () => {
    const refused = { ...relay(true), iceServers: () => Promise.reject(new Error('denied')) };
    for (const r of [undefined, relay(false), refused]) {
      expect(await partyIceServers(r)).toEqual(DEFAULT_ICE_SERVERS);
    }
  });
});
