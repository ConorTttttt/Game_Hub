import type { AgentPubKeyB64 } from '@holochain/client';
import { AGENT_KEY, isText, parseObject } from '../lobby/messages.js';

/** Says which record in the network of signed results is mine. */
export type CareerClaim = {
  player: AgentPubKeyB64;
  /** The signature of that key over my key in the lobby, in base64. */
  proof: string;
};

/** What friends and clan members tell each other in the lobby. Nobody else gets it. */
export type CareerMessage = {
  type: 'career';
  /** Missing if the sender does not show their career. */
  claim: CareerClaim | undefined;
  /** Asks the receiver to answer with theirs. */
  ask: boolean;
};

const PROOF = /^[A-Za-z0-9+/]{86}==$/;

/** Undefined for anything that is not a complete, well-formed message about a career. */
export function parseCareerMessage(content: string): CareerMessage | undefined {
  const m = parseObject(content);
  if (m?.type !== 'career') return undefined;
  const ask = m.ask === true;
  if (m.claim === undefined) return { type: 'career', claim: undefined, ask };
  if (typeof m.claim !== 'object' || m.claim === null) return undefined;
  const { player, proof } = m.claim as Record<string, unknown>;
  if (!isText(player, 60) || !AGENT_KEY.test(player)) return undefined;
  if (!isText(proof, 88) || !PROOF.test(proof)) return undefined;
  return { type: 'career', claim: { player, proof }, ask };
}
