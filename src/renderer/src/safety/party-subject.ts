import { encodeHashToBase64, type AgentPubKey } from '@holochain/client';
import { notifyError } from '@holochain-open-dev/elements';
import { get, toPromise } from '@holochain-open-dev/stores';
import { msg } from '@lit/localize';
import { GROUP_STREAM } from '../groups/foyer.js';
import type { GroupStore } from '../groups/group-store.js';
import { openSafetyDialog } from './open-safety.js';
import type { SafetySubject, Statement } from './safety-store.js';

/** What a report about a party member needs: who they are, and what they wrote in the chat. */
async function partySubject(groupStore: GroupStore, agent: AgentPubKey): Promise<SafetySubject> {
  const key = encodeHashToBase64(agent);
  const [profile, group, foyer] = await Promise.all([
    toPromise(groupStore.profilesStore.profiles.get(agent)!),
    toPromise(groupStore.groupProfile),
    groupStore.foyerReady,
  ]);
  const said: Statement[] = [];
  for (const { from, payload } of get(get(foyer.streams)[GROUP_STREAM].messages)) {
    if (payload.type !== 'Msg' || encodeHashToBase64(from) !== key) continue;
    said.push({ text: payload.text, at: payload.created });
  }
  return {
    place: 'party',
    agent: key,
    nickname: profile?.entry.nickname ?? key.slice(0, 10),
    party: { dnaHash: encodeHashToBase64(groupStore.groupDnaHash), name: group?.name ?? '' },
    said,
  };
}

export async function openMemberSafetyDialog(groupStore: GroupStore, agent: AgentPubKey) {
  try {
    openSafetyDialog(await partySubject(groupStore, agent));
  } catch (e) {
    console.error('[safety]', e);
    notifyError(msg('That did not work. Try again in a moment.'));
  }
}
