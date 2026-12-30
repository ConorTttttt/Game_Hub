import type { AgentPubKeyB64 } from '@holochain/client';
import type { ToolCompatibilityId } from '@theweave/moss-types';

/** The foyer stream of a party that carries match results between its players. */
export const MATCH_STREAM = '_match';

const MAX_PLAYERS = 16;
const MAX_MATCH_ID = 100;
/** Bounds for the ratings that others claim, so that a false one moves mine only so far. */
const MIN_RATING = 100;
const MAX_RATING = 3000;

/** 1 is the best place. Players with the same place are level. */
export type Placement = { agent: AgentPubKeyB64; place: number };

/**
 * What one player says about a match. Each player signs their own statement, and a match
 * counts once the statements of all its players agree.
 */
export type MatchStatement = {
  v: 1;
  game: ToolCompatibilityId;
  /** The id that the game gives the match. All its players report the same one. */
  match: string;
  /** Who says this: their key in the party, and the key that signs. */
  agent: AgentPubKeyB64;
  key: string;
  /** Sorted by agent. */
  players: Placement[];
  /** The rating of this player in the game before the match. */
  rating: number;
  /** When the match was played, in milliseconds. */
  at: number;
};

/** The exact text that was signed, because writing the statement anew could change it. */
export type SignedStatement = { text: string; signature: string };

export type MatchMessage = {
  statement: SignedStatement;
  /** Asks the receiver to answer with their own statement. */
  ask: boolean;
};

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const isText = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= max;

function parseJson(text: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(text);
    return isObject(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

/** Sorted by agent, or undefined if these cannot be the players of one match. */
export function cleanPlayers(value: unknown): Placement[] | undefined {
  if (!Array.isArray(value) || value.length < 2 || value.length > MAX_PLAYERS) return undefined;
  const players: Placement[] = [];
  for (const player of value) {
    if (!isObject(player) || !isText(player.agent, 60)) return undefined;
    const { agent, place } = player;
    if (!Number.isInteger(place) || (place as number) < 1 || (place as number) > MAX_PLAYERS) {
      return undefined;
    }
    players.push({ agent, place: place as number });
  }
  if (new Set(players.map((p) => p.agent)).size !== players.length) return undefined;
  return players.sort((a, b) => (a.agent < b.agent ? -1 : 1));
}

export const isMatchId = (value: unknown): value is string => isText(value, MAX_MATCH_ID);

/** Undefined for anything that is not a complete, well-formed statement. */
export function parseStatement(text: string): MatchStatement | undefined {
  const s = parseJson(text);
  if (!s || s.v !== 1) return undefined;
  const players = cleanPlayers(s.players);
  if (!players || !isMatchId(s.match) || !isText(s.game, 64)) return undefined;
  if (!isText(s.agent, 60) || !isText(s.key, 60)) return undefined;
  if (!players.some((p) => p.agent === s.agent)) return undefined;
  if (!Number.isFinite(s.rating) || !Number.isFinite(s.at)) return undefined;
  return {
    v: 1,
    game: s.game,
    match: s.match,
    agent: s.agent,
    key: s.key,
    players,
    rating: Math.min(MAX_RATING, Math.max(MIN_RATING, s.rating as number)),
    at: s.at as number,
  };
}

export function parseMatchMessage(content: string): MatchMessage | undefined {
  const m = parseJson(content);
  if (!m || !isObject(m.statement)) return undefined;
  const { text, signature } = m.statement;
  if (!isText(text, 4000) || !isText(signature, 100)) return undefined;
  return { statement: { text, signature }, ask: m.ask === true };
}

export function sameResult(a: Placement[], b: Placement[]): boolean {
  return (
    a.length === b.length && a.every((p, i) => p.agent === b[i].agent && p.place === b[i].place)
  );
}
