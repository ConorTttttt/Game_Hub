import { decodeHashFromBase64, encodeHashToBase64, type DnaHashB64 } from '@holochain/client';
import { get } from '@holochain-open-dev/stores';
import { msg, str } from '@lit/localize';
import type { ToolCompatibilityId } from '@theweave/moss-types';
import { appIdFromAppletHash } from '@theweave/utils';
import { OPEN_PARTY_EVENT, tell } from '../lobby/create-lobby-store.js';
import { hostParty, joinParty } from '../lobby/lobby-party.js';
import type { ReadyParty } from '../lobby/lobby-store.js';
import type { MossStore } from '../moss-store.js';
import type { ToolAndCurationInfo } from '../types.js';
import { QuickMatch, type JoinedParty } from './quick-match.js';

/** The game that Play now offers. One game means one queue, so that few players still meet. */
const PLAY_NOW_TOOL = 'salvo';
/** So that the end of a match still reaches the opponent before my copy of it goes. */
const REMOVE_PARTY_AFTER_MS = 60_000;

export function playNowGame(
  games: Record<ToolCompatibilityId, ToolAndCurationInfo>,
): ToolAndCurationInfo | undefined {
  return Object.values(games).find((g) => g.toolInfoAndVersions.id === PLAY_NOW_TOOL);
}

export function createQuickMatch(mossStore: MossStore): QuickMatch {
  const { lobby, persistedStore } = mossStore;
  const { finishedParties } = persistedStore;
  const mask = (text: string) => get(mossStore.safety.mask)(text);
  const game = (id: ToolCompatibilityId): ToolAndCurationInfo => {
    const found = get(mossStore.storeGames)[id];
    if (!found) throw new Error('The store does not have this game.');
    return found;
  };
  const title = (id: ToolCompatibilityId) =>
    get(mossStore.storeGames)[id]?.toolInfoAndVersions.title ?? '';

  /** Parties are removed one after the other, as each removal reloads the list of parties. */
  let removing: Promise<unknown> = Promise.resolve();
  const removeParty = (party: DnaHashB64) => {
    removing = removing
      .then(() => mossStore.leaveGroup(decodeHashFromBase64(party)))
      .catch((e) => console.warn('[quick match] A party could not be removed', e))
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
  // What was left just before Game Hub closed.
  const leftOver = finishedParties.value();
  setTimeout(() => leftOver.forEach(removeParty), REMOVE_PARTY_AFTER_MS);

  /** Adds my key in the game, which the opponent's game needs to reach mine. */
  const withKey = async (party: ReadyParty): Promise<JoinedParty> => {
    if (!party.appletHash) {
      leaveParty(party);
      throw new Error('The game of the party did not arrive.');
    }
    const [client] = await mossStore.getAppClient(appIdFromAppletHash(party.appletHash));
    return { party, key: encodeHashToBase64(client.myPubKey) };
  };

  const quickMatch = new QuickMatch({
    myKey: () => get(lobby.state).myKey,
    nickname: () => get(lobby.state).settings.nickname,
    blocked: () => get(lobby.state).settings.blocked,
    audience: () => lobby.audience(),
    send: (content, to) => lobby.sendContent(content, to),
    hostParty: async (id, nickname) => {
      const { party, invite } = await hostParty(mossStore, game(id), nickname);
      return { ...(await withKey(party)), invite };
    },
    joinParty: async (invite, id, nickname) =>
      withKey(await joinParty(mossStore, invite, id, game(id), nickname)),
    openParty: (party) =>
      window.dispatchEvent(new CustomEvent<ReadyParty>(OPEN_PARTY_EVENT, { detail: party })),
    leaveParty,
    onOpponent: ({ nickname }, id) =>
      void tell(title(id), msg(str`${mask(nickname)} is up for a match. It starts in a moment.`)),
    interested: (id) => get(lobby.state).settings.games.includes(id),
    onSeeker: ({ nickname, game: id }) =>
      void tell(title(id), msg(str`${mask(nickname)} is looking for an opponent`)),
  });

  let wasOn = false;
  lobby.state.subscribe(({ status }) => {
    const on = status === 'on';
    if (wasOn && !on) quickMatch.lobbyClosed();
    else if (on) void quickMatch.lobbyChanged();
    wasOn = on;
  });
  return quickMatch;
}
