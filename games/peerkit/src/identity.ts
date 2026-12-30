import * as ed25519 from '@noble/ed25519';
import { sha512 } from '@noble/hashes/sha2.js';
import type { AgentKeyPair } from '@peerkit/peerkit';

import type { PlayerId } from './party-link.js';

ed25519.hashes.sha512 = sha512;

const KEY_BYTES = 32;

const statement = (player: PlayerId): Uint8Array =>
  new TextEncoder().encode(`peerkit agent of ${player}`);

/**
 * The network access bytes of a player. Peerkit sends its agent key in front
 * of them without a proof that the sender holds it, so they carry the proof:
 * the key's signature under the player it belongs to.
 */
export function proveAgent(keys: AgentKeyPair, player: PlayerId): Uint8Array {
  return keys.sign(statement(player));
}

/** Whether the agent key in front of the access bytes belongs to this player. */
export function agentBelongsTo(accessBytes: Uint8Array, player: PlayerId): boolean {
  try {
    return ed25519.verify(
      accessBytes.subarray(KEY_BYTES),
      statement(player),
      accessBytes.subarray(0, KEY_BYTES),
    );
  } catch {
    return false;
  }
}
