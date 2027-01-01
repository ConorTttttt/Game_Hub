import { get } from '@holochain-open-dev/stores';
import type { EntryHash } from '@holochain/client';
import type { SignedResults } from '@theweave/api';
import { storeGameOf } from '../matches/create-match-store.js';
import type { MossStore } from '../moss-store.js';
import { connectToRecords } from './career-connection.js';
import { CareerStore } from './career-store.js';

/** The id of the game whose results are kept, as the store names it. */
const CAREER_GAME = 'ironhold';

/** The signed results, for the game that keeps careers and no other. Undefined without a career. */
export async function gameResults(
  mossStore: MossStore,
  appletHash: EntryHash,
): Promise<SignedResults | undefined> {
  const { results } = mossStore.career;
  if (!results) return undefined;
  return (await storeGameOf(mossStore, appletHash))?.toolId === CAREER_GAME ? results : undefined;
}

export function createCareerStore(mossStore: MossStore): CareerStore {
  const { lobby, clans } = mossStore;
  const inLobby = () => get(lobby.state);
  let appId: string | undefined;

  return new CareerStore({
    connect: async () => {
      const id = await window.electronAPI.joinRecords();
      appId = id;
      return connectToRecords(async () => (await mossStore.getAppClient(id))[0]);
    },
    disconnect: async () => {
      if (appId) await mossStore.closeAppClient(appId);
      await window.electronAPI.leaveRecords();
    },
    lobbyKey: () => (inLobby().status === 'on' ? inLobby().myKey : undefined),
    circle: () => {
      const { friends, blocked } = inLobby().settings;
      const known = friends.filter((f) => f.state === 'friends').map((f) => f.agent);
      return [...new Set([...known, ...clans.mates()])].filter((a) => !blocked.includes(a));
    },
    reachable: () => {
      const { status, settings, online } = inLobby();
      if (status !== 'on' || settings.visibility === 'hidden') return [];
      return online.map((p) => p.agent);
    },
    send: (content, to) => lobby.sendContent(content, to),
    loadSettings: () => mossStore.persistedStore.careerSettings.value(),
    saveSettings: (settings) => mossStore.persistedStore.careerSettings.set(settings),
  });
}
