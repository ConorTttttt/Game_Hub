import type { AgentPubKeyB64 } from '@holochain/client';
import type { ToolCompatibilityId } from '@theweave/moss-types';
import {
  parseStatement,
  sameResult,
  type MatchStatement,
  type Placement,
  type SignedStatement,
} from './match-statement.js';

/** A match as it is kept on this computer. */
export type MatchRecord = {
  /** Unique among my matches. See `recordId`. */
  id: string;
  game: ToolCompatibilityId;
  /** The name of the game, for when the store no longer has it. */
  title: string;
  /** The DNA hash of the party, in base64. */
  group: string;
  match: string;
  me: AgentPubKeyB64;
  at: number;
  /** Sorted by agent, as my copy of the game reported it. */
  players: Placement[];
  names: Record<AgentPubKeyB64, string>;
  /** What each player signed, me included. */
  statements: Record<AgentPubKeyB64, SignedStatement>;
};

/**
 * `waiting`: not all others have confirmed the result. `disputed`: somebody reports another
 * result. Only confirmed matches count for ratings and achievements.
 */
export type MatchStatus = 'waiting' | 'disputed' | 'confirmed';
export type Outcome = 'won' | 'drew' | 'lost';

/** A match with what follows from its statements. */
export type PlayedMatch = {
  id: string;
  game: ToolCompatibilityId;
  title: string;
  at: number;
  status: MatchStatus;
  outcome: Outcome;
  myPlace: number;
  opponents: {
    agent: AgentPubKeyB64;
    name: string | undefined;
    place: number;
    /** What they said their rating was before the match. Undefined until they confirm. */
    rating: number | undefined;
  }[];
};

/** Two parties never share a match, whatever ids their games choose. */
export const recordId = (group: string, game: ToolCompatibilityId, match: string) =>
  `${group}|${game}|${match}`;

function outcomeOf(players: Placement[], myPlace: number): Outcome {
  if (players.every((p) => p.place === myPlace)) return 'drew';
  return players.every((p) => p.place >= myPlace) ? 'won' : 'lost';
}

export function statementOf(
  record: MatchRecord,
  agent: AgentPubKeyB64,
): MatchStatement | undefined {
  const signed = record.statements[agent];
  return signed && parseStatement(signed.text);
}

export function agrees(record: MatchRecord, agent: AgentPubKeyB64): boolean {
  const statement = statementOf(record, agent);
  return !!statement && sameResult(statement.players, record.players);
}

export function playedMatch(record: MatchRecord): PlayedMatch {
  const { id, game, title, at, players, me, names } = record;
  const others = players.filter((p) => p.agent !== me);
  const myPlace = players.find((p) => p.agent === me)!.place;
  const status = others.some((p) => record.statements[p.agent] && !agrees(record, p.agent))
    ? 'disputed'
    : others.every((p) => record.statements[p.agent])
      ? 'confirmed'
      : 'waiting';
  return {
    id,
    game,
    title,
    at,
    status,
    outcome: outcomeOf(players, myPlace),
    myPlace,
    opponents: others.map(({ agent, place }) => ({
      agent,
      place,
      name: names[agent],
      rating: statementOf(record, agent)?.rating,
    })),
  };
}
