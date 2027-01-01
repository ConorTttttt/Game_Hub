import {
  type ActionHash,
  decodeHashFromBase64,
  encodeHashToBase64,
  type AgentPubKey,
  type AppClient,
  type Signal,
} from '@holochain/client';
import { encode } from '@msgpack/msgpack';
import { fromUint8Array } from 'js-base64';
import type { ChatNews, WrittenMessage } from './clan-chat.js';
import type { ClanConnection, ClanInfo, ClanRole } from './clan-store.js';
import { cleanNickname } from '../lobby/messages.js';

/** As the clan zome returns it. */
type ZomeClan = {
  leader: AgentPubKey;
  info: ClanInfo | null;
  members: { agent: AgentPubKey; lobbyKey: AgentPubKey; nickname: string; role: ClanRole }[];
};

type ZomeMessage = { text: string; nickname: string; lobbyKey: AgentPubKey };
/** Times are in microseconds. */
type ZomeChatMessage = {
  hash: ActionHash;
  author: AgentPubKey;
  at: number;
  message: ZomeMessage | null;
};
type ZomeNews = {
  from: AgentPubKey;
  at: number;
  news:
    | { type: 'said'; hash: ActionHash; message: ZomeMessage }
    | { type: 'takenBack'; hash: ActionHash };
};

function toWritten(
  hash: ActionHash,
  author: AgentPubKey,
  at: number,
  { text, nickname, lobbyKey }: ZomeMessage,
): WrittenMessage {
  return {
    hash: encodeHashToBase64(hash),
    author: encodeHashToBase64(author),
    at: Math.floor(at / 1000),
    text,
    nickname: cleanNickname(nickname) ?? '?',
    lobbyKey: encodeHashToBase64(lobbyKey),
  };
}

function toNews({ from, at, news }: ZomeNews): ChatNews {
  return news.type === 'said'
    ? { type: 'said', message: toWritten(news.hash, from, at, news.message) }
    : {
        type: 'takenBack',
        hash: encodeHashToBase64(news.hash),
        author: encodeHashToBase64(from),
      };
}

/** The clan zome. `client` is asked for on every call, because a dropped connection is replaced. */
export function connectToClan(
  client: () => Promise<AppClient>,
  onChat: (news: ChatNews) => void,
): ClanConnection {
  let listeningTo: AppClient | undefined;
  const connected = async () => {
    const current = await client();
    if (current !== listeningTo) {
      listeningTo = current;
      current.on('signal', (signal: Signal) => {
        if (signal.type === 'app') onChat(toNews(signal.value.payload as ZomeNews));
      });
    }
    return current;
  };
  const call = async <T>(fn_name: string, payload: unknown = null): Promise<T> =>
    (await connected()).callZome({ role_name: 'clan', zome_name: 'clan', fn_name, payload });

  return {
    clan: async () => {
      const { leader, info, members } = await call<ZomeClan>('get_clan');
      return {
        leader: encodeHashToBase64(leader),
        info: info ?? undefined,
        members: members.map(({ agent, lobbyKey, nickname, role }) => ({
          agent: encodeHashToBase64(agent),
          lobbyKey: encodeHashToBase64(lobbyKey),
          nickname: cleanNickname(nickname) ?? '?',
          role,
        })),
      };
    },
    messages: async (known) => {
      const hashes = [...known.keys()].map((hash) => decodeHashFromBase64(hash));
      const messages = new Map<string, WrittenMessage>();
      for (const m of await call<ZomeChatMessage[]>('get_messages', hashes)) {
        const hash = encodeHashToBase64(m.hash);
        const written = m.message ? toWritten(m.hash, m.author, m.at, m.message) : known.get(hash);
        if (written) messages.set(hash, written);
      }
      return messages;
    },
    say: async (text, nickname, lobbyKey, to) => {
      const said = await call<ZomeChatMessage>('say', {
        message: { text, nickname, lobbyKey: decodeHashFromBase64(lobbyKey) },
        to: to.map((agent) => decodeHashFromBase64(agent)),
      });
      return toWritten(said.hash, said.author, said.at, said.message!);
    },
    takeBack: (hash, to) =>
      call('take_back', {
        hash: decodeHashFromBase64(hash),
        to: to.map((agent) => decodeHashFromBase64(agent)),
      }),
    setInfo: (info) => call('set_info', info),
    introduceMyself: (nickname, lobbyKey) =>
      call('introduce_myself', { nickname, lobbyKey: decodeHashFromBase64(lobbyKey) }),
    leave: () => call('leave'),
    appoint: (member) => call('appoint', decodeHashFromBase64(member)),
    admit: async (member, lobbyKey) =>
      fromUint8Array(
        encode(
          await call('admit', {
            member: decodeHashFromBase64(member),
            lobbyKey: decodeHashFromBase64(lobbyKey),
          }),
        ),
      ),
  };
}
