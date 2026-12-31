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
import { isMatchMode, MATCH_MODES, type MatchMode } from './modes.js';

export const REFUSALS = ['gone', 'full', 'version', 'declined', 'failed'] as const;
export type Refusal = (typeof REFUSALS)[number];

/**
 * What players in the lobby send each other about open matches. None of it is stored in
 * the network. `match-list` goes to everybody, and so does `match-open` unless the match is only for
 * players whom the host invites. The rest goes to one player.
 */
export type OpenMatchMessage =
  | { type: 'match-list' }
  | {
      type: 'match-open';
      id: string;
      game: ToolCompatibilityId;
      mode: MatchMode;
      version: string;
      nickname: string;
      /** How many places are gone, the host's included. */
      taken: number;
      /** Whether the host lets each player in themselves. */
      approve: boolean;
      /** The host asks me in particular. */
      invited: boolean;
    }
  | { type: 'match-gone'; id: string }
  // From a player to the host.
  | { type: 'match-ask'; id: string; nickname: string; version: string }
  /** Repeated while I have a seat. The key is my own in the game, once I am in the party. */
  | { type: 'match-here'; id: string; key: AgentPubKeyB64 | undefined }
  | { type: 'match-leave'; id: string }
  | { type: 'match-got-start'; id: string }
  // From the host to a player.
  | { type: 'match-wait'; id: string; seated: boolean }
  | { type: 'match-no'; id: string; reason: Refusal }
  | { type: 'match-seat'; id: string; invite: PartyInvite }
  | { type: 'match-lobby'; id: string; names: string[] }
  | { type: 'match-start'; id: string; roster: string; names: string[] };

/** Who plays what. Everybody in a match gets the same text, byte for byte. */
export type Roster = {
  id: string;
  mode: MatchMode;
  version: string;
  /** The players' keys in the game, the host first. */
  players: AgentPubKeyB64[];
};

const ID = /^[0-9a-f]{32}$/;
const MAX_PLAYERS = 4;

const isKey = (value: unknown): value is AgentPubKeyB64 =>
  typeof value === 'string' && AGENT_KEY.test(value);

export const rosterText = ({ id, mode, version, players }: Roster): string =>
  JSON.stringify({ match_id: id, mode, game_version: version, players });

export function parseRoster(text: string): Roster | undefined {
  const r = parseObject(text);
  if (!r || typeof r.match_id !== 'string' || !isMatchMode(r.mode)) return undefined;
  if (!isText(r.game_version, 40) || !Array.isArray(r.players) || !r.players.every(isKey)) {
    return undefined;
  }
  const { least, most } = MATCH_MODES[r.mode];
  const { players } = r;
  if (players.length < least || players.length > most) return undefined;
  if (new Set(players).size !== players.length) return undefined;
  const roster = { id: r.match_id, mode: r.mode, version: r.game_version, players };
  return rosterText(roster) === text ? roster : undefined;
}

function parseNames(value: unknown): string[] | undefined {
  if (!Array.isArray(value) || value.length > MAX_PLAYERS) return undefined;
  const names = value.map(cleanNickname);
  return names.every((name): name is string => !!name) ? names : undefined;
}

/** Undefined for anything that is not a complete, well-formed message about a match. */
export function parseOpenMatchMessage(content: string): OpenMatchMessage | undefined {
  const m = parseObject(content);
  if (!m) return undefined;
  if (m.type === 'match-list') return { type: 'match-list' };
  const { id } = m;
  if (typeof id !== 'string' || !ID.test(id)) return undefined;
  switch (m.type) {
    case 'match-open': {
      const { game, mode, version, taken } = m;
      const nickname = cleanNickname(m.nickname);
      if (!nickname || !isMatchMode(mode) || !isText(game, 64) || !isText(version, 40)) {
        return undefined;
      }
      if (typeof taken !== 'number' || !Number.isInteger(taken)) return undefined;
      if (taken < 1 || taken > MATCH_MODES[mode].most) return undefined;
      const [approve, invited] = [m.approve === true, m.invited === true];
      return { type: m.type, id, game, mode, version, nickname, taken, approve, invited };
    }
    case 'match-ask': {
      const nickname = cleanNickname(m.nickname);
      if (!nickname || !isText(m.version, 40)) return undefined;
      return { type: m.type, id, nickname, version: m.version };
    }
    case 'match-here':
      return { type: m.type, id, key: isKey(m.key) ? m.key : undefined };
    case 'match-wait':
      return { type: m.type, id, seated: m.seated === true };
    case 'match-no': {
      const reason = REFUSALS.find((r) => r === m.reason);
      return reason && { type: m.type, id, reason };
    }
    case 'match-seat': {
      const invite = parseInvite(m.invite);
      return invite && { type: m.type, id, invite };
    }
    case 'match-lobby': {
      const names = parseNames(m.names);
      return names && { type: m.type, id, names };
    }
    case 'match-start': {
      const names = parseNames(m.names);
      const roster = isText(m.roster, 1000) ? parseRoster(m.roster) : undefined;
      if (!names || roster?.id !== id || roster.players.length !== names.length) return undefined;
      return { type: m.type, id, roster: m.roster as string, names };
    }
    case 'match-gone':
    case 'match-leave':
    case 'match-got-start':
      return { type: m.type, id };
    default:
      return undefined;
  }
}
