import type { AgentPubKeyB64 } from '@holochain/client';
import type { ToolCompatibilityId } from '@theweave/moss-types';
import type { Friend } from './friends.js';

/** Each player reports about every 20 seconds, so this allows for two lost reports. */
export const ONLINE_FOR_MS = 50_000;
/** So that one player cannot fill the page. */
export const MAX_ADVERTS_PER_PLAYER = 3;

export type OnlinePlayer = {
  agent: AgentPubKeyB64;
  nickname: string;
  games: ToolCompatibilityId[];
  away: boolean;
  /** Their own words about how they are, or empty. */
  text: string;
  playing: ToolCompatibilityId | undefined;
  lastSeen: number;
};

export type LobbyAdvert = {
  hash: string;
  author: AgentPubKeyB64;
  nickname: string;
  game: ToolCompatibilityId;
  note: string;
  /** How many others the author looks for. */
  players: number;
  postedAt: number;
  /** Undefined: right now. */
  startsAt: number | undefined;
  expiresAt: number;
};

/** A friend, and how they are in the lobby now if they are there. */
export type FriendInView = { friend: Friend; player: OnlinePlayer | undefined };

export type GameDemand = {
  game: ToolCompatibilityId;
  /** Players who would play it and are not in a game. */
  free: number;
  playing: number;
  adverts: number;
};

export function stillOnline(players: OnlinePlayer[], now: number): OnlinePlayer[] {
  return players.filter((player) => now - player.lastSeen < ONLINE_FOR_MS);
}

/** The lower, the sooner somebody can play with them. */
const busyness = (player: OnlinePlayer) => (player.away ? 2 : player.playing ? 1 : 0);

/** Free players first, so that whoever can play now is at the top. */
export function sortPlayers(players: OnlinePlayer[]): OnlinePlayer[] {
  return [...players].sort(
    (a, b) =>
      busyness(a) - busyness(b) ||
      a.nickname.localeCompare(b.nickname, undefined, { sensitivity: 'base' }) ||
      a.agent.localeCompare(b.agent),
  );
}

/**
 * The adverts to show: open ones for games that this store has, a few per player,
 * soonest first. An advert without a start is for right now.
 */
export function visibleAdverts(
  adverts: LobbyAdvert[],
  opts: { now: number; knownGames: ReadonlySet<ToolCompatibilityId>; blocked: readonly string[] },
): LobbyAdvert[] {
  const perPlayer = new Map<string, number>();
  return [...adverts]
    .sort((a, b) => b.postedAt - a.postedAt)
    .filter((advert) => {
      if (advert.expiresAt <= opts.now) return false;
      if (!opts.knownGames.has(advert.game) || opts.blocked.includes(advert.author)) return false;
      const count = perPlayer.get(advert.author) ?? 0;
      perPlayer.set(advert.author, count + 1);
      return count < MAX_ADVERTS_PER_PLAYER;
    })
    .sort((a, b) => (a.startsAt ?? 0) - (b.startsAt ?? 0) || b.postedAt - a.postedAt);
}

/**
 * Every game with how much company it has at the moment, the best first, so that a
 * player whose first choice is empty sees where the others are.
 */
export function rankGames(
  games: ToolCompatibilityId[],
  players: OnlinePlayer[],
  adverts: LobbyAdvert[],
): GameDemand[] {
  return games
    .map((game, index) => ({
      index,
      demand: {
        game,
        free: players.filter((p) => busyness(p) === 0 && p.games.includes(game)).length,
        playing: players.filter((p) => p.playing === game).length,
        adverts: adverts.filter((a) => a.game === game).length,
      },
    }))
    .sort(
      (a, b) =>
        b.demand.free + b.demand.adverts - (a.demand.free + a.demand.adverts) ||
        b.demand.playing - a.demand.playing ||
        a.index - b.index,
    )
    .map(({ demand }) => demand);
}

/** Online friends first, those who can play now at the top. */
export function sortFriends(friends: Friend[], online: OnlinePlayer[]): FriendInView[] {
  const byAgent = new Map(online.map((player) => [player.agent, player]));
  const rank = ({ player }: FriendInView) => (player ? busyness(player) : 3);
  return friends
    .map((friend) => ({
      friend,
      player: friend.state === 'friends' ? byAgent.get(friend.agent) : undefined,
    }))
    .sort(
      (a, b) =>
        rank(a) - rank(b) ||
        a.friend.nickname.localeCompare(b.friend.nickname, undefined, { sensitivity: 'base' }) ||
        a.friend.agent.localeCompare(b.friend.agent),
    );
}

/** When an advert closes: an hour after its start. */
export function advertExpiry(startsAt: number | undefined, now: number): number {
  return Math.max(startsAt ?? now, now) + 60 * 60 * 1000;
}
