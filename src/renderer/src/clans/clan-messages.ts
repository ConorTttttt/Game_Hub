import type { AgentPubKeyB64 } from '@holochain/client';
import { AGENT_KEY, cleanNickname, isText, parseObject } from '../lobby/messages.js';

/** What it takes to join a clan's network. The main process has the same type in `clan.ts`. */
export type ClanKeys = {
  networkSeed: string;
  leader: AgentPubKeyB64;
  member: AgentPubKeyB64;
  /** The signed admission in base64. None for the leader. */
  admission: string | undefined;
};

/**
 * How a player gets into a clan. This travels in the lobby, from player to player, because
 * whoever is not in the clan yet cannot be reached in its network. What a clan is doing
 * besides that stays in its own network.
 */
export type ClanMessage =
  /** From the leader or an officer. `moved`: the receiver's own clan goes on in a new network. */
  | { type: 'clan-ask'; id: string; name: string; tag: string; moved: boolean }
  /** The key that I made for this clan. Repeated until I am let in. */
  | { type: 'clan-yes'; id: string; key: AgentPubKeyB64 }
  | { type: 'clan-no'; id: string }
  /** The invitation no longer counts. */
  | { type: 'clan-gone'; id: string }
  | { type: 'clan-welcome'; id: string; seed: string; leader: AgentPubKeyB64; admission: string }
  /** To the leader: this network, named by its leader's key, was given up. Where is the clan? */
  | { type: 'clan-where'; clan: AgentPubKeyB64 }
  /** From the leader: the clan goes on without you. */
  | { type: 'clan-out'; clan: AgentPubKeyB64 };

export const MAX_CLAN_NAME = 40;
export const MAX_ABOUT = 200;
const TAG = /^[\p{L}\p{N}]{2,5}$/u;
const ID = /^[0-9a-f-]{36}$/;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

export const isTag = (value: unknown): value is string =>
  typeof value === 'string' && TAG.test(value);

const isKey = (value: unknown): value is AgentPubKeyB64 =>
  typeof value === 'string' && AGENT_KEY.test(value);

/** Undefined for anything that is not a complete, well-formed message about a clan. */
export function parseClanMessage(content: string): ClanMessage | undefined {
  const m = parseObject(content);
  if (!m) return undefined;
  if (m.type === 'clan-where' || m.type === 'clan-out') {
    return isKey(m.clan) ? { type: m.type, clan: m.clan } : undefined;
  }
  const { id } = m;
  if (typeof id !== 'string' || !ID.test(id)) return undefined;
  switch (m.type) {
    case 'clan-ask': {
      const name = cleanNickname(m.name);
      if (!name || !isTag(m.tag)) return undefined;
      return { type: m.type, id, name, tag: m.tag, moved: m.moved === true };
    }
    case 'clan-yes':
      return isKey(m.key) ? { type: m.type, id, key: m.key } : undefined;
    case 'clan-welcome': {
      const { seed, leader, admission } = m;
      if (!isText(seed, 200) || !isKey(leader)) return undefined;
      if (!isText(admission, 2000) || !BASE64.test(admission)) return undefined;
      return { type: m.type, id, seed, leader, admission };
    }
    case 'clan-no':
    case 'clan-gone':
      return { type: m.type, id };
    default:
      return undefined;
  }
}
