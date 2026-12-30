import type { AgentPubKeyB64 } from '@holochain/client';
import { AGENT_KEY, cleanNickname } from './messages.js';

const PREFIX = 'gamehub-friend:';

/** Who to ask. The nickname is only for show: the key says who it is. */
export type FriendCode = { agent: AgentPubKeyB64; nickname: string };

/** The text in the QR code of a player. It is no secret, as they still have to accept. */
export function friendCode({ agent, nickname }: FriendCode): string {
  return `${PREFIX}${agent}/${encodeURIComponent(nickname)}`;
}

/** Finds the code in a text, which may have more around it. */
export function parseFriendCode(text: string): FriendCode | undefined {
  const [, agent, name] = /gamehub-friend:([\w-]+)\/([^\s/]+)/.exec(text) ?? [];
  if (!agent || !AGENT_KEY.test(agent)) return undefined;
  try {
    const nickname = cleanNickname(decodeURIComponent(name));
    return nickname ? { agent, nickname } : undefined;
  } catch {
    return undefined;
  }
}
