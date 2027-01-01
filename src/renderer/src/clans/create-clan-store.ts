import { get } from '@holochain-open-dev/stores';
import { msg, str } from '@lit/localize';
import { tell } from '../lobby/create-lobby-store.js';
import type { MossStore } from '../moss-store.js';
import { connectToClan } from './clan-connection.js';
import { ClanStore, type ClanNews } from './clan-store.js';

function newsText(news: ClanNews, clan: string): string {
  switch (news) {
    case 'joined':
      return msg(str`You are now in ${clan}`);
    case 'moved':
      return msg(str`${clan} moved to a new private network, and you came along`);
    case 'removed':
      return msg(str`You are no longer in ${clan}`);
    case 'disbanded':
      return msg(str`${clan} was disbanded`);
  }
}

export function createClanStore(mossStore: MossStore): ClanStore {
  const { lobby } = mossStore;
  const mask = (text: string) => get(mossStore.safety.mask)(text);
  const inLobby = () => get(lobby.state);

  const clans = new ClanStore({
    lobbyKey: () => (inLobby().status === 'on' ? inLobby().myKey : undefined),
    nickname: () => inLobby().settings.nickname,
    friendName: (agent) =>
      inLobby().settings.friends.find((f) => f.agent === agent && f.state === 'friends')?.nickname,
    online: () => inLobby().online.map((p) => p.agent),
    send: (content, to) => lobby.sendContent(content, to),
    newKey: () => window.electronAPI.newClanKey(),
    newSeed: () => window.electronAPI.newClanSeed(),
    install: (keys) => window.electronAPI.installClan(keys),
    uninstall: async (appId) => {
      await mossStore.closeAppClient(appId);
      await window.electronAPI.uninstallClan(appId);
    },
    connect: (appId, onChat) =>
      connectToClan(async () => (await mossStore.getAppClient(appId))[0], onChat),
    isBlocked: (lobbyKey) => inLobby().settings.blocked.includes(lobbyKey),
    isFocused: () => document.hasFocus(),
    loadSettings: () => mossStore.persistedStore.clanSettings.value(),
    saveSettings: (settings) => mossStore.persistedStore.clanSettings.set(settings),
    onInvite: ({ nickname, name }) =>
      void tell(msg('Clan'), msg(str`${mask(nickname)} invites you to ${mask(name)}`)),
    onUnread: ({ nickname, text }) => void tell(msg('Clan'), mask(`${nickname}: ${text}`)),
    onNews: (news, clan) => void tell(msg('Clan'), newsText(news, mask(clan))),
  });
  return clans;
}
