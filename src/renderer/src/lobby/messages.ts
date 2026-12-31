import type { AgentPubKeyB64 } from '@holochain/client';
import type { ToolCompatibilityId } from '@theweave/moss-types';

/** What it takes to join a party. Only sent to a player whom the host accepted. */
export type PartyInvite = { networkSeed: string; progenitor: AgentPubKeyB64 | null };

/** What keeps two friends lists in step. See `friends.ts`. */
export type FriendMessage =
  | {
      type: 'friend';
      nickname: string;
      /** Whether the sender knows that the receiver has them on the list too. */
      sure: boolean;
      /** The code of the request that the receiver sent in a party. */
      code: string | undefined;
    }
  | { type: 'unfriend' };

/** What a party member sends within the party to become friends in the lobby. */
export type PartyFriendAsk = { lobbyKey: AgentPubKeyB64; nickname: string; code: string };

/** What players in the lobby send each other. None of it is stored in the network. */
export type LobbyMessage =
  | {
      type: 'status';
      nickname: string;
      /** The games they would play, most of all when somebody else would too. */
      games: ToolCompatibilityId[];
      /** They are here but not at the computer, or do not want to play now. */
      away: boolean;
      /** Their own words about how they are. Empty if they wrote none. */
      text: string;
      /** The game they are in now. */
      playing: ToolCompatibilityId | undefined;
      /** Asks the receiver to answer with their own status. */
      ask: boolean;
    }
  | { type: 'bye' }
  | { type: 'request'; advert: string; nickname: string }
  | { type: 'accept'; advert: string; invite: PartyInvite }
  | { type: 'decline'; advert: string }
  /** An advert for one friend, which only travels in this message. */
  | { type: 'invite'; advert: string; game: ToolCompatibilityId }
  | FriendMessage;

const MAX_NICKNAME = 40;
export const MAX_STATUS_TEXT = 80;
/** The foyer stream of a party that carries friend requests. */
export const FRIEND_STREAM = '_friend';
export const MAX_STATUS_GAMES = 30;

export const isText = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= max;

/** Texts come from strangers: one line, without characters that reorder the text around them. */
function cleanLine(value: unknown, max: number): string {
  if (typeof value !== 'string') return '';
  return Array.from(
    value
      .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '')
      .replace(/\s+/g, ' ')
      .trim(),
  )
    .slice(0, max)
    .join('');
}

export function cleanNickname(value: unknown): string | undefined {
  return cleanLine(value, MAX_NICKNAME) || undefined;
}

export function cleanStatusText(value: unknown): string {
  return cleanLine(value, MAX_STATUS_TEXT);
}

export function parseInvite(value: unknown): PartyInvite | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const { networkSeed, progenitor } = value as Record<string, unknown>;
  if (!isText(networkSeed, 200)) return undefined;
  if (progenitor !== null && !isText(progenitor, 60)) return undefined;
  return { networkSeed, progenitor };
}

export function parseObject(content: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(content);
    return typeof value === 'object' && value !== null
      ? (value as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

/** An agent key in base64. Messages go to this key, so it has to be a possible one. */
export const AGENT_KEY = /^uhCAk[A-Za-z0-9_-]{48}$/;

export function parsePartyFriendAsk(content: string): PartyFriendAsk | undefined {
  const m = parseObject(content);
  const nickname = cleanNickname(m?.nickname);
  if (!m || !nickname || !isText(m.code, 60)) return undefined;
  if (typeof m.lobbyKey !== 'string' || !AGENT_KEY.test(m.lobbyKey)) return undefined;
  return { lobbyKey: m.lobbyKey, nickname, code: m.code };
}

/** Undefined for anything that is not a complete, well-formed message. */
export function parseLobbyMessage(content: string): LobbyMessage | undefined {
  const m = parseObject(content);
  if (!m) return undefined;
  switch (m.type) {
    case 'status': {
      const nickname = cleanNickname(m.nickname);
      if (!nickname || !Array.isArray(m.games)) return undefined;
      return {
        type: 'status',
        nickname,
        games: m.games.filter((g): g is string => isText(g, 64)).slice(0, MAX_STATUS_GAMES),
        away: m.away === true,
        text: cleanStatusText(m.text),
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
    case 'invite':
      return isText(m.advert, 60) && isText(m.game, 64)
        ? { type: 'invite', advert: m.advert, game: m.game }
        : undefined;
    case 'friend': {
      const nickname = cleanNickname(m.nickname);
      if (!nickname) return undefined;
      const code = isText(m.code, 60) ? m.code : undefined;
      return { type: 'friend', nickname, sure: m.sure === true, code };
    }
    case 'unfriend':
      return { type: 'unfriend' };
    default:
      return undefined;
  }
}
