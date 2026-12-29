import type { AgentPubKeyB64 } from '@holochain/client';
import type { ToolCompatibilityId } from '@theweave/moss-types';

/** What it takes to join a party. Only sent to a player whom the host accepted. */
export type PartyInvite = { networkSeed: string; progenitor: AgentPubKeyB64 | null };

/** What players in the lobby send each other. None of it is stored in the network. */
export type LobbyMessage =
  | {
      type: 'status';
      nickname: string;
      /** The games they would play, most of all when somebody else would too. */
      games: ToolCompatibilityId[];
      /** The game they are in now. */
      playing: ToolCompatibilityId | undefined;
      /** Asks the receiver to answer with their own status. */
      ask: boolean;
    }
  | { type: 'bye' }
  | { type: 'request'; advert: string; nickname: string }
  | { type: 'accept'; advert: string; invite: PartyInvite }
  | { type: 'decline'; advert: string };

const MAX_NICKNAME = 40;
export const MAX_STATUS_GAMES = 30;

const isText = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= max;

/** Names come from strangers: one line, without characters that reorder the text around them. */
export function cleanNickname(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const name = Array.from(
    value
      .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '')
      .replace(/\s+/g, ' ')
      .trim(),
  )
    .slice(0, MAX_NICKNAME)
    .join('');
  return name || undefined;
}

function parseInvite(value: unknown): PartyInvite | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const { networkSeed, progenitor } = value as Record<string, unknown>;
  if (!isText(networkSeed, 200)) return undefined;
  if (progenitor !== null && !isText(progenitor, 60)) return undefined;
  return { networkSeed, progenitor };
}

/** Undefined for anything that is not a complete, well-formed message. */
export function parseLobbyMessage(content: string): LobbyMessage | undefined {
  let value: unknown;
  try {
    value = JSON.parse(content);
  } catch {
    return undefined;
  }
  if (typeof value !== 'object' || value === null) return undefined;
  const m = value as Record<string, unknown>;
  switch (m.type) {
    case 'status': {
      const nickname = cleanNickname(m.nickname);
      if (!nickname || !Array.isArray(m.games)) return undefined;
      return {
        type: 'status',
        nickname,
        games: m.games.filter((g): g is string => isText(g, 64)).slice(0, MAX_STATUS_GAMES),
        playing: isText(m.playing, 64) ? m.playing : undefined,
        ask: m.ask === true,
      };
    }
    case 'bye':
      return { type: 'bye' };
    case 'request': {
      const nickname = cleanNickname(m.nickname);
      if (!nickname || !isText(m.advert, 60)) return undefined;
      return { type: 'request', advert: m.advert, nickname };
    }
    case 'accept': {
      const invite = parseInvite(m.invite);
      if (!invite || !isText(m.advert, 60)) return undefined;
      return { type: 'accept', advert: m.advert, invite };
    }
    case 'decline':
      return isText(m.advert, 60) ? { type: 'decline', advert: m.advert } : undefined;
    default:
      return undefined;
  }
}
