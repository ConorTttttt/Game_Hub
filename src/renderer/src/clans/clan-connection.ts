import {
  decodeHashFromBase64,
  encodeHashToBase64,
  type AgentPubKey,
  type AppClient,
} from '@holochain/client';
import { encode } from '@msgpack/msgpack';
import { fromUint8Array } from 'js-base64';
import type { ClanConnection, ClanInfo, ClanRole } from './clan-store.js';
import { cleanNickname } from '../lobby/messages.js';

/** As the clan zome returns it. */
type ZomeClan = {
  leader: AgentPubKey;
  info: ClanInfo | null;
  members: { agent: AgentPubKey; lobbyKey: AgentPubKey; nickname: string; role: ClanRole }[];
};

/** The clan zome. `client` is asked for on every call, because a dropped connection is replaced. */
export function connectToClan(client: () => Promise<AppClient>): ClanConnection {
  const call = async <T>(fn_name: string, payload: unknown = null): Promise<T> =>
    (await client()).callZome({ role_name: 'clan', zome_name: 'clan', fn_name, payload });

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
