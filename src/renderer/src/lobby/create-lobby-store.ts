import { decodeHashFromBase64, encodeHashToBase64 } from '@holochain/client';
import { get } from '@holochain-open-dev/stores';
import { notify } from '@holochain-open-dev/elements';
import { msg, str } from '@lit/localize';
import type { ToolCompatibilityId } from '@theweave/moss-types';
import { toolCompatibilityIdFromDistInfoString } from '@theweave/utils';
import { liveFoyer } from '../groups/live-foyer.js';
import type { MossStore } from '../moss-store.js';
import type { ToolAndCurationInfo } from '../types.js';
import { connectToLobby } from './lobby-connection.js';
import { hostParty, joinParty } from './lobby-party.js';
import { FRIEND_STREAM } from './messages.js';
import { LobbyStore, type ReadyParty } from './lobby-store.js';

export const OPEN_PARTY_EVENT = 'lobby-party-ready';

/** Tells me in the window, or with a notification of the system when I look elsewhere. */
export async function tell(title: string, body: string) {
  notify(`${title}: ${body}`, 'primary', undefined, 8000);
  if (await window.electronAPI.isMainWindowFocused()) return;
  const notification = {
    title,
    body,
    notification_type: 'lobby',
    icon_src: undefined,
    urgency: 'high' as const,
    timestamp: Date.now(),
  };
  await window.electronAPI.notification(notification, true, true, undefined, msg('Game Hub'));
}

export function createLobbyStore(mossStore: MossStore): LobbyStore {
  const game = (id: ToolCompatibilityId): ToolAndCurationInfo => {
    const found = get(mossStore.storeGames)[id];
    if (!found) throw new Error('The store does not have this game.');
    return found;
  };
  const title = (id: ToolCompatibilityId) => game(id).toolInfoAndVersions.title;
  const mask = (text: string) => get(mossStore.safety.mask)(text);
  let appId: string | undefined;

  return new LobbyStore({
    connect: async (onMessage) => {
      const id = await window.electronAPI.joinLobby();
      appId = id;
      return connectToLobby(
        async () => (await mossStore.getAppClient(id))[0],
        (gameId) => {
          const { toolListUrl, toolInfoAndVersions } = game(gameId);
          const { id: toolId, versionBranch } = toolInfoAndVersions;
          return { toolListUrl, toolId, versionBranch };
        },
        onMessage,
      );
    },
    disconnect: async () => {
      if (appId) await mossStore.closeAppClient(appId);
      await window.electronAPI.leaveLobby();
    },
    hostParty: (advert, nickname) => hostParty(mossStore, game(advert.game), nickname),
    joinParty: (invite, advert, nickname) =>
      joinParty(mossStore, invite, advert.game, game(advert.game), nickname),
    openParty: (party) =>
      window.dispatchEvent(new CustomEvent<ReadyParty>(OPEN_PARTY_EVENT, { detail: party })),
    sendInParty: async (group, to, content) => {
      const foyer = await liveFoyer((hash) => mossStore.groupStore(hash), group);
      await foyer.client.sendContent(FRIEND_STREAM, content, [decodeHashFromBase64(to)]);
    },
    hasGame: (id) => !!get(mossStore.storeGames)[id],
    playing: () => {
      const view = get(mossStore.dashboardState());
      if (view.viewType !== 'group' || !view.appletHash) return undefined;
      const applet = get(mossStore.appletStores.get(view.appletHash)!);
      if (applet.status !== 'complete') return undefined;
      try {
        const id = toolCompatibilityIdFromDistInfoString(applet.value.applet.distribution_info);
        // Private tools of a party are nobody's business in the lobby.
        return get(mossStore.storeGames)[id] ? id : undefined;
      } catch (e) {
        console.warn(`[lobby] No game id for ${encodeHashToBase64(view.appletHash)}`, e);
        return undefined;
      }
    },
    loadSettings: () => mossStore.persistedStore.lobbySettings.value(),
    saveSettings: (settings) => mossStore.persistedStore.lobbySettings.set(settings),
    onRequest: ({ nickname }, advert) =>
      void tell(title(advert.game), msg(str`${mask(nickname)} wants to play`)),
    onNewAdvert: ({ nickname, game: id }) =>
      void tell(title(id), msg(str`${mask(nickname)} is looking for players`)),
    onFriendRequest: ({ nickname }) =>
      void tell(msg('Friends'), msg(str`${mask(nickname)} wants to be friends`)),
    onInvite: ({ nickname, game: id }) =>
      void tell(title(id), msg(str`${mask(nickname)} invites you to play`)),
    onInviteDeclined: (nickname) =>
      void tell(msg('Friends'), msg(str`${mask(nickname)} cannot play right now`)),
    receiveReport: (from, content) => mossStore.reportMail.receive(from, content),
    receiveQuickMatch: (from, content) => mossStore.quickMatch.receive(from, content),
    receiveOpenMatches: (from, content) => mossStore.openMatches.receive(from, content),
    receiveClans: (from, content) => mossStore.clans.receive(from, content),
    receiveCareers: (from, content) => mossStore.career.receive(from, content),
    clanMates: () => mossStore.clans.mates(),
    clanTag: () => mossStore.clans.tag(),
    sendReports: () => {
      void mossStore.moderators.refreshIfOld();
      mossStore.reportMail
        .sendWaiting()
        .catch((e) => console.warn('[safety] A report could not be sent', e));
    },
  });
}
