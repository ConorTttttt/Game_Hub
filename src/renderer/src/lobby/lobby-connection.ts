import {
  decodeHashFromBase64,
  encodeHashToBase64,
  type ActionHash,
  type AgentPubKey,
  type AgentPubKeyB64,
  type AppClient,
  type Signal,
} from '@holochain/client';
import { deriveToolCompatibilityId } from '@theweave/utils';
import type { ToolCompatibilityId } from '@theweave/moss-types';
import type { LobbyConnection } from './lobby-store.js';
import type { LobbyAdvert } from './lobby-view.js';
import { cleanNickname } from './messages.js';

/** The entry types of the lobby zome. Times are in microseconds. */
type GameRef = { toolListUrl: string; toolId: string; versionBranch: string };
type AdvertEntry = {
  game: GameRef;
  nickname: string;
  note: string;
  players: number;
  startsAt: number | null;
  expiresAt: number;
};
type PostedAdvert = {
  hash: ActionHash;
  author: AgentPubKey;
  postedAt: number;
  advert: AdvertEntry;
};
type ReceivedMessage = { content: string; from: AgentPubKey };

const toMs = (micros: number) => Math.floor(micros / 1000);
const toMicros = (ms: number) => ms * 1000;

function toAdvert({ hash, author, postedAt, advert }: PostedAdvert): LobbyAdvert | undefined {
  const nickname = cleanNickname(advert.nickname);
  if (!nickname) return undefined;
  return {
    hash: encodeHashToBase64(hash),
    author: encodeHashToBase64(author),
    nickname,
    game: deriveToolCompatibilityId(advert.game),
    note: advert.note,
    players: advert.players,
    postedAt: toMs(postedAt),
    startsAt: advert.startsAt === null ? undefined : toMs(advert.startsAt),
    expiresAt: toMs(advert.expiresAt),
  };
}

/**
 * The lobby zome. `client` is asked for on every call, because a dropped connection
 * to the conductor is replaced by a new client.
 */
export async function connectToLobby(
  client: () => Promise<AppClient>,
  gameRef: (game: ToolCompatibilityId) => GameRef | undefined,
  onMessage: (from: AgentPubKeyB64, content: string) => void,
): Promise<LobbyConnection> {
  let listeningTo: AppClient | undefined;
  const connected = async () => {
    const current = await client();
    if (current !== listeningTo) {
      listeningTo = current;
      current.on('signal', (signal: Signal) => {
        if (signal.type !== 'app') return;
        const { content, from } = signal.value.payload as ReceivedMessage;
        onMessage(encodeHashToBase64(from), content);
      });
    }
    return current;
  };
  const call = async <T>(fn_name: string, payload: unknown = null): Promise<T> =>
    (await connected()).callZome({ role_name: 'lobby', zome_name: 'lobby', fn_name, payload });

  return {
    myKey: encodeHashToBase64((await connected()).myPubKey),
    postAdvert: async ({ game, nickname, note, players, startsAt, expiresAt }) => {
      const ref = gameRef(game);
      if (!ref) throw new Error('The store does not have this game.');
      const entry: AdvertEntry = {
        game: ref,
        nickname,
        note,
        players,
        startsAt: startsAt === undefined ? null : toMicros(startsAt),
        expiresAt: toMicros(expiresAt),
      };
      await call('post_advert', entry);
    },
    withdrawAdvert: (hash) => call('withdraw_advert', decodeHashFromBase64(hash)),
    adverts: async () =>
      (await call<PostedAdvert[]>('get_adverts'))
        .map(toAdvert)
        .filter((advert): advert is LobbyAdvert => !!advert),
    arrive: () => call('arrive'),
    recentAgents: async () =>
      (await call<AgentPubKey[]>('get_recent_agents')).map((agent) => encodeHashToBase64(agent)),
    send: (content, to) => call('send_message', { content, agents: to.map(decodeHashFromBase64) }),
  };
}
