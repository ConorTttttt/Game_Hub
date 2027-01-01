import {
  decodeHashFromBase64,
  encodeHashToBase64,
  type AgentPubKey,
  type EntryHash,
} from '@holochain/client';
import { get, toPromise } from '@holochain-open-dev/stores';
import { notify } from '@holochain-open-dev/elements';
import { msg, str } from '@lit/localize';
import type { MatchResult } from '@theweave/api';
import { toolCompatibilityIdFromDistInfoString } from '@theweave/utils';
import type { GroupStore } from '../groups/group-store.js';
import { liveFoyer } from '../groups/live-foyer.js';
import { isAdvertisedGame } from '../lobby/lobby-party.js';
import type { MossStore } from '../moss-store.js';
import { achievementTexts } from './achievement-texts.js';
import { MATCH_STREAM } from './match-statement.js';
import { MatchStore, type SavedMatches } from './match-store.js';

export function createMatchStore(mossStore: MossStore): MatchStore {
  const groupStore = (group: string) => mossStore.groupStore(decodeHashFromBase64(group));

  return new MatchStore({
    load: async () => {
      const history = await window.electronAPI.loadMatches();
      return history ? (JSON.parse(history) as SavedMatches) : undefined;
    },
    save: (matches) => window.electronAPI.saveMatches(JSON.stringify(matches)),
    publicKey: () => window.electronAPI.matchPublicKey(),
    sign: (text) => window.electronAPI.signMatch(text),
    verify: ({ text, signature }, key) => window.electronAPI.verifyMatch(text, signature, key),
    send: async (group, to, content) => {
      const foyer = await liveFoyer(
        (hash) => mossStore.groupStore(hash),
        decodeHashFromBase64(group),
      );
      await foyer.client.sendContent(MATCH_STREAM, content, to.map(decodeHashFromBase64));
    },
    online: async (group) => {
      const store = await groupStore(group);
      return Object.entries((store && get(store.peerStatuses())) ?? {})
        .filter(([, { status }]) => status !== 'offline')
        .map(([agent]) => agent);
    },
    onUnlocked: ({ id }) => {
      const { title } = achievementTexts()[id];
      notify(msg(str`Achievement unlocked: ${title}`), 'success', undefined, 8000);
    },
  });
}

async function nameOf(groupStore: GroupStore, agent: AgentPubKey): Promise<string | undefined> {
  const profile = await groupStore.profilesStore.client
    .getAgentProfile(agent)
    .catch(() => undefined);
  return profile?.entry.nickname;
}

/**
 * The game of the store that is installed here. A Tool that only claims to be one could make
 * up losses for me.
 */
export async function storeGameOf(mossStore: MossStore, appletHash: EntryHash) {
  const { applet } = await toPromise(mossStore.appletStores.get(appletHash)!);
  const id = toolCompatibilityIdFromDistInfoString(applet.distribution_info);
  const game = get(mossStore.storeGames)[id];
  if (!game || !isAdvertisedGame(applet, id, game)) return undefined;
  const { id: toolId, title } = game.toolInfoAndVersions;
  return { id, toolId, title };
}

/** Takes in what a game reports with `reportMatch` of the Weave API. */
export async function reportMatch(
  mossStore: MossStore,
  appletHash: EntryHash,
  { matchId, players, startedAt }: MatchResult,
): Promise<void> {
  const game = await storeGameOf(mossStore, appletHash);
  if (!game) {
    throw new Error('Game Hub does not know this game from its store.');
  }
  const groupStores = await toPromise(mossStore.groupsForApplet.get(appletHash)!);
  const [groupStore] = groupStores.values();
  if (!groupStore) throw new Error('No group store found for applet.');

  const names: Record<string, string> = {};
  for (const { agent } of players) {
    const name = await nameOf(groupStore, agent);
    if (name) names[encodeHashToBase64(agent)] = name;
  }
  await mossStore.matches.report({
    game: game.id,
    title: game.title,
    group: encodeHashToBase64(groupStore.groupDnaHash),
    me: encodeHashToBase64(groupStore.groupClient.myPubKey),
    match: matchId,
    players: players.map(({ agent, place }) => ({ agent: encodeHashToBase64(agent), place })),
    names,
    startedAt,
  });
}
