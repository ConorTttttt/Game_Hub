import type { AgentPubKeyB64 } from '@holochain/client';
import type { ToolCompatibilityId } from '@theweave/moss-types';
import {
  AGENT_KEY,
  cleanNickname,
  isText,
  parseInvite,
  parseObject,
  type PartyInvite,
} from '../lobby/messages.js';

/**
 * What players who pressed Play now tell each other. The messages travel in the lobby.
 * All but `seek` and `unseek` belong to one pairing, which its host names with an `id`.
 */
export type QuickMatchMessage =
  /** I look for somebody to play this with, since that time. Repeated while I look. */
  | { type: 'seek'; game: ToolCompatibilityId; nickname: string; since: number }
  | { type: 'unseek' }
  /** We look for the same, so let us play. I make the party. */
  | { type: 'pair'; id: string; game: ToolCompatibilityId; nickname: string }
  | { type: 'pair-yes'; id: string }
  | { type: 'pair-no'; id: string }
  | { type: 'pair-invite'; id: string; invite: PartyInvite }
  /**
   * I am still in this pairing. `round` is the last round that I am ready for: 0 while
   * my party is not ready, and one more than the round that ended to ask for a rematch.
   */
  | { type: 'pair-here'; id: string; round: number; key: AgentPubKeyB64 | undefined }
  | { type: 'pair-end'; id: string };

const MAX_ROUND = 1000;

/** Undefined for anything that is not a complete, well-formed message of this kind. */
export function parseQuickMatchMessage(content: string): QuickMatchMessage | undefined {
  const m = parseObject(content);
  if (!m) return undefined;
  if (m.type === 'unseek') return { type: 'unseek' };
  if (m.type === 'seek') {
    const nickname = cleanNickname(m.nickname);
    const { game, since } = m;
    if (!nickname || !isText(game, 64) || !Number.isSafeInteger(since)) return undefined;
    return { type: 'seek', game, nickname, since: since as number };
  }
  const { id } = m;
  if (!isText(id, 60)) return undefined;
  switch (m.type) {
    case 'pair': {
      const nickname = cleanNickname(m.nickname);
      if (!nickname || !isText(m.game, 64)) return undefined;
      return { type: 'pair', id, game: m.game, nickname };
    }
    case 'pair-yes':
    case 'pair-no':
    case 'pair-end':
      return { type: m.type, id };
    case 'pair-invite': {
      const invite = parseInvite(m.invite);
      return invite && { type: 'pair-invite', id, invite };
    }
    case 'pair-here': {
      const round = m.round as number;
      if (!Number.isInteger(round) || round < 0 || round > MAX_ROUND) return undefined;
      const key = typeof m.key === 'string' && AGENT_KEY.test(m.key) ? m.key : undefined;
      // Whoever is ready to play has to say under which key.
      if (round > 0 && !key) return undefined;
      return { type: 'pair-here', id, round, key };
    }
    default:
      return undefined;
  }
}
