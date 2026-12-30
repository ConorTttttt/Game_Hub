import type { AgentPubKeyB64 } from '@holochain/client';
import { decodeHashFromBase64 } from '@holochain/client';

/**
 * Whether the conductor's peer list for a DNA holds this agent. Each item is
 * signed JSON, `{ agentInfo: '{"agent": <32-byte key, base64url>, ...}' }`.
 * The conductor checked the signatures before it stored them.
 */
export function agentInfosInclude(infos: readonly unknown[], agent: AgentPubKeyB64): boolean {
  const key = Buffer.from(decodeHashFromBase64(agent).slice(3, 35)).toString('base64url');
  return infos.some((info) => {
    try {
      const outer = typeof info === 'string' ? JSON.parse(info) : info;
      const inner =
        typeof outer.agentInfo === 'string' ? JSON.parse(outer.agentInfo) : outer.agentInfo;
      return Buffer.from(inner.agent, 'base64').toString('base64url') === key;
    } catch {
      return false;
    }
  });
}
