import { decode, encode } from '@msgpack/msgpack';

import type { PlayerId } from './party-link.js';

/** The messages that players exchange over the party link to connect. */
export type Signal =
  /** "I am in the game": the libp2p peer that a player runs. `reply` asks for one back. */
  | { kind: 'hello'; from: PlayerId; peer: string; reply: boolean }
  | { kind: 'offer'; from: PlayerId; id: string; toPeer: string; sdp: string }
  | { kind: 'answer'; from: PlayerId; id: string; sdp: string; secret: string };

const FIELDS: Record<Signal['kind'], Record<string, 'string' | 'boolean'>> = {
  hello: { peer: 'string', reply: 'boolean' },
  offer: { id: 'string', toPeer: 'string', sdp: 'string' },
  answer: { id: 'string', sdp: 'string', secret: 'string' },
};

const MARK = 'peerkit-party/1';

export function encodeSignal(signal: Signal): Uint8Array {
  return encode({ mark: MARK, ...signal });
}

/** The signal in a message, or nothing if it is some other message of the game. */
export function decodeSignal(data: Uint8Array): Signal | undefined {
  let value: unknown;
  try {
    value = decode(data);
  } catch {
    return undefined;
  }
  if (typeof value !== 'object' || value === null) return undefined;
  const record = value as Record<string, unknown>;
  if (record.mark !== MARK || typeof record.from !== 'string') return undefined;
  const fields = Object.hasOwn(FIELDS, String(record.kind))
    ? FIELDS[record.kind as Signal['kind']]
    : undefined;
  if (!fields) return undefined;
  for (const [name, type] of Object.entries(fields)) {
    if (typeof record[name] !== type) return undefined;
  }
  return record as unknown as Signal;
}
