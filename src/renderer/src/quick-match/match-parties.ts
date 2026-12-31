import { decodeHashFromBase64, encodeHashToBase64, type DnaHashB64 } from '@holochain/client';
import { get } from '@holochain-open-dev/stores';
import type { ToolCompatibilityId } from '@theweave/moss-types';
import { appIdFromAppletHash } from '@theweave/utils';
import { hostParty, joinParty } from '../lobby/lobby-party.js';
import type { ReadyParty } from '../lobby/lobby-store.js';
import type { PartyInvite } from '../lobby/messages.js';
import type { MossStore } from '../moss-store.js';
import type { ToolAndCurationInfo } from '../types.js';
import { oneAtATime } from './one-at-a-time.js';
import type { JoinedParty } from './quick-match.js';

/** So that the end of a match still reaches the others before my copy of it goes. */
const REMOVE_PARTY_AFTER_MS = 60_000;

export type MatchParties = ReturnType<typeof matchParties>;

/** Makes, joins and removes the parties that last for one match with strangers. */
export function matchParties(mossStore: MossStore) {
  const { finishedParties } = mossStore.persistedStore;
  const game = (id: ToolCompatibilityId): ToolAndCurationInfo => {
    const found = get(mossStore.storeGames)[id];
    if (!found) throw new Error('The store does not have this game.');
    return found;
  };

  // Removing a party reloads the list of parties, which breaks one that is being set up.
  const inTurn = oneAtATime();
  const removeParty = (party: DnaHashB64) => {
    void inTurn(() => mossStore.leaveGroup(decodeHashFromBase64(party)))
      .catch((e) => console.warn('[matches] A party could not be removed', e))
      .then(() => finishedParties.set(finishedParties.value().filter((p) => p !== party)));
  };

  const leaveParty = ({ groupDnaHash }: ReadyParty) => {
    const party = encodeHashToBase64(groupDnaHash);
    finishedParties.set([...finishedParties.value(), party]);
    const view = get(mossStore.dashboardState());
    if (view.viewType === 'group' && encodeHashToBase64(view.groupHash) === party) {
      mossStore.setDashboardState({
        viewType: 'personal',
        viewState: { type: 'moss', name: 'tool-library' },
      });
    }
    setTimeout(() => removeParty(party), REMOVE_PARTY_AFTER_MS);
  };

  /** Adds my key in the game, which the games of the others need to reach mine. */
  const withKey = async (party: ReadyParty): Promise<JoinedParty> => {
    if (!party.appletHash) {
      leaveParty(party);
      throw new Error('The game of the party did not arrive.');
    }
    const [client] = await mossStore.getAppClient(appIdFromAppletHash(party.appletHash));
    return { party, key: encodeHashToBase64(client.myPubKey) };
  };

  return {
    hostParty: (id: ToolCompatibilityId, nickname: string) =>
      inTurn(async () => {
        const { party, invite } = await hostParty(mossStore, game(id), nickname);
        return { ...(await withKey(party)), invite };
      }),
    joinParty: (invite: PartyInvite, id: ToolCompatibilityId, nickname: string) =>
      inTurn(async () => withKey(await joinParty(mossStore, invite, id, game(id), nickname))),
    leaveParty,
    /** Removes what was left just before Game Hub closed. */
    removeLeftOver: () => {
      const leftOver = finishedParties.value();
      setTimeout(() => leftOver.forEach(removeParty), REMOVE_PARTY_AFTER_MS);
    },
  };
}
