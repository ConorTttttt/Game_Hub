import { isOp, MAX_OPS, type Op } from './drawing';
import type { PlayerId } from './link';

export const MAX_TEXT = 60;
const MAX_NAME = 40;
export const MAX_PLAYERS = 32;

export interface Settings {
  rounds: number;
  drawSeconds: number;
}

export const ROUND_CHOICES = [1, 2, 3, 5];
export const TIME_CHOICES = [40, 60, 80, 120];

export type Phase = 'picking' | 'drawing' | 'reveal' | 'finished';

export interface MatchPlayer {
  id: PlayerId;
  name: string;
  score: number;
  /** Points from the current turn. */
  gained: number;
  guessed: boolean;
  /** Has had their turn to draw in this round. */
  drawn: boolean;
}

/**
 * A match, as its host knows it. The host sends all of it after each change, so a player who
 * missed something is right again after the next one.
 */
export interface Match {
  id: string;
  host: PlayerId;
  /** Goes up when another player takes over as host. */
  term: number;
  /** Goes up with each change by the same host. */
  rev: number;
  settings: Settings;
  phase: Phase;
  round: number;
  /** Counts the drawings of the match. */
  turn: number;
  drawer: PlayerId;
  /** Hidden letters are `_`. Empty until the drawer has picked. */
  mask: string;
  /** Null until the turn is over. Only the drawer knows it before that. */
  word: string | null;
  /** Time left in the phase when this was sent. Clocks of players may differ, so it is no date. */
  leftMs: number;
  players: MatchPlayer[];
}

export type Message =
  /**
   * Says that a player is there. `ops` is how long the drawing of the turn is, from its drawer.
   * `lost` says that the player knows of no match.
   */
  | { t: 'here'; name: string; turn?: number; ops?: number; lost?: boolean }
  | { t: 'match'; match: Match }
  /** Drawer to host. */
  | { t: 'picked'; turn: number; mask: string }
  | { t: 'right'; turn: number; player: PlayerId }
  | { t: 'word'; turn: number; word: string }
  /** Guesser to drawer only, so that nobody can read an answer off the network. */
  | { t: 'guess'; turn: number; text: string }
  | { t: 'close'; turn: number; text: string }
  /** Drawer to everyone: a guess that was wrong. */
  | { t: 'wrong'; turn: number; player: PlayerId; text: string }
  | { t: 'ink'; turn: number; from: number; ops: Op[] }
  | { t: 'resend'; turn: number; from: number };

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function encode(message: Message): Uint8Array {
  return encoder.encode(JSON.stringify(message));
}

/** Undefined for anything that is not a well-formed message. */
export function decode(data: Uint8Array): Message | undefined {
  try {
    const message = JSON.parse(decoder.decode(data)) as Message;
    return isMessage(message) ? message : undefined;
  } catch {
    return undefined;
  }
}

const isText = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max;
const isCount = (v: unknown, max = Number.MAX_SAFE_INTEGER): v is number =>
  Number.isInteger(v) && (v as number) >= 0 && (v as number) <= max;
const isId = (v: unknown): v is string => isText(v, 200);

function isMessage(m: Message): boolean {
  switch (m.t) {
    case 'here':
      return (
        isText(m.name, MAX_NAME) &&
        (m.turn === undefined || isCount(m.turn)) &&
        (m.ops === undefined || isCount(m.ops, MAX_OPS))
      );
    case 'match':
      return isMatch(m.match);
    case 'picked':
      return isCount(m.turn) && isText(m.mask, MAX_TEXT) && m.mask.length > 0;
    case 'right':
      return isCount(m.turn) && isId(m.player);
    case 'word':
      return isCount(m.turn) && isText(m.word, MAX_TEXT);
    case 'guess':
    case 'close':
      return isCount(m.turn) && isText(m.text, MAX_TEXT);
    case 'wrong':
      return isCount(m.turn) && isId(m.player) && isText(m.text, MAX_TEXT);
    case 'ink':
      return (
        isCount(m.turn) && isCount(m.from, MAX_OPS) && Array.isArray(m.ops) && m.ops.every(isOp)
      );
    case 'resend':
      return isCount(m.turn) && isCount(m.from, MAX_OPS);
    default:
      return false;
  }
}

function isMatch(m: Match): boolean {
  return (
    isId(m.id) &&
    isId(m.host) &&
    isCount(m.term) &&
    isCount(m.rev) &&
    isCount(m.settings.rounds, 20) &&
    isCount(m.settings.drawSeconds, 600) &&
    ['picking', 'drawing', 'reveal', 'finished'].includes(m.phase) &&
    isCount(m.round) &&
    isCount(m.turn) &&
    isId(m.drawer) &&
    isText(m.mask, MAX_TEXT) &&
    (m.word === null || isText(m.word, MAX_TEXT)) &&
    isCount(m.leftMs, 600_000) &&
    Array.isArray(m.players) &&
    m.players.length <= MAX_PLAYERS &&
    m.players.every(
      (p) =>
        isId(p.id) &&
        isText(p.name, MAX_NAME) &&
        isCount(p.score) &&
        isCount(p.gained) &&
        typeof p.guessed === 'boolean' &&
        typeof p.drawn === 'boolean',
    )
  );
}

export function cleanName(name: string): string {
  return name.trim().slice(0, MAX_NAME) || 'Player';
}
