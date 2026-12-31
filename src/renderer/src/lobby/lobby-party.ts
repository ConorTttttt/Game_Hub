import type { AppInfo, DnaHash, EntryHash, ProvisionedCell } from '@holochain/client';
import { msg, str } from '@lit/localize';
import type { ToolCompatibilityId } from '@theweave/moss-types';
import { toolCompatibilityIdFromDistInfoString } from '@theweave/utils';
import type { Applet } from '@theweave/group-client';
import type { GroupStore } from '../groups/group-store.js';
import { partialModifiersFromDnaModifiers } from '../invite-link.js';
import type { MossStore } from '../moss-store.js';
import type { ToolAndCurationInfo } from '../types.js';
import type { ReadyParty } from './lobby-store.js';
import type { PartyInvite } from './messages.js';

/** How long a new member looks for the game before the party opens without it. */
const FIND_GAME_FOR_MS = 120_000;
const FIND_GAME_EVERY_MS = 2_000;

const groupCell = (appInfo: AppInfo) => appInfo.cell_info['group'][0].value as ProvisionedCell;

/** The party's store, with me in it under the name that I have in the lobby. */
async function enterParty(
  mossStore: MossStore,
  groupDnaHash: DnaHash,
  nickname: string,
): Promise<GroupStore> {
  const groupStore = await mossStore.groupStore(groupDnaHash);
  if (!groupStore) throw new Error('The party did not start.');
  const { client } = groupStore.profilesStore;
  if (!(await client.getAgentProfile(groupStore.groupClient.myPubKey))) {
    const avatar = mossStore.persistedStore.personas.value()[0]?.fields.avatar;
    await client.createProfile({ nickname, fields: avatar ? { avatar } : {} });
  }
  return groupStore;
}

/** Runs a step of setting up a party. If it fails, the unfinished party does not stay. */
async function orLeave<T>(
  mossStore: MossStore,
  groupDnaHash: DnaHash,
  step: () => Promise<T>,
): Promise<T> {
  try {
    return await step();
  } catch (e) {
    await mossStore
      .leaveGroup(groupDnaHash)
      .catch((err) => console.warn('[lobby] An unfinished party could not be removed', err));
    throw e;
  }
}

/** Makes a party of its own for a match, so that strangers never enter an existing one. */
export async function hostParty(
  mossStore: MossStore,
  game: ToolAndCurationInfo,
  nickname: string,
): Promise<{ party: ReadyParty; invite: PartyInvite }> {
  const { title, icon } = game.toolInfoAndVersions;
  const appInfo = await mossStore.createGroup(msg(str`${title} with ${nickname}`), icon, true);
  const cell = groupCell(appInfo);
  const groupDnaHash = cell.cell_id[0];
  const appletHash = await orLeave(mossStore, groupDnaHash, async () => {
    const groupStore = await enterParty(mossStore, groupDnaHash, nickname);
    const installed = await groupStore.installAndAdvertiseApplet(game, title);
    await mossStore.reloadAfterAppletActivation(groupStore);
    return installed;
  });
  const { networkSeed, progenitor } = partialModifiersFromDnaModifiers(cell.dna_modifiers);
  return {
    party: { groupDnaHash, appletHash },
    invite: { networkSeed, progenitor: progenitor ?? null },
  };
}

/**
 * Whether an applet in the party is the advertised game, in a version that my own
 * store lists. The host is a stranger, so nothing else is installed without asking.
 */
export function isAdvertisedGame(
  applet: Pick<Applet, 'distribution_info' | 'sha256_webhapp' | 'sha256_happ'>,
  gameId: ToolCompatibilityId,
  game: ToolAndCurationInfo,
): boolean {
  try {
    if (toolCompatibilityIdFromDistInfoString(applet.distribution_info) !== gameId) return false;
  } catch {
    return false;
  }
  return game.toolInfoAndVersions.versions.some(
    ({ hashes }) =>
      hashes.webhappSha256 === applet.sha256_webhapp && hashes.happSha256 === applet.sha256_happ,
  );
}

async function findGame(
  groupStore: GroupStore,
  gameId: ToolCompatibilityId,
  game: ToolAndCurationInfo,
): Promise<EntryHash | undefined> {
  const until = Date.now() + FIND_GAME_FOR_MS;
  while (Date.now() < until) {
    for (const [appletHash] of await groupStore.groupClient.getUnjoinedApplets(true)) {
      const applet = await groupStore.groupClient.getApplet(appletHash, true);
      if (applet && isAdvertisedGame(applet, gameId, game)) return appletHash;
    }
    await new Promise((resolve) => setTimeout(resolve, FIND_GAME_EVERY_MS));
  }
  return undefined;
}

export async function joinParty(
  mossStore: MossStore,
  invite: PartyInvite,
  gameId: ToolCompatibilityId,
  game: ToolAndCurationInfo,
  nickname: string,
): Promise<ReadyParty> {
  const appInfo = await mossStore.joinGroup(invite.networkSeed, invite.progenitor);
  const groupDnaHash = groupCell(appInfo).cell_id[0];
  return orLeave(mossStore, groupDnaHash, async () => {
    const groupStore = await enterParty(mossStore, groupDnaHash, nickname);
    const appletHash = await findGame(groupStore, gameId, game);
    if (appletHash) {
      await groupStore.installApplet(appletHash);
      await mossStore.reloadAfterAppletActivation(groupStore);
    }
    return { groupDnaHash, appletHash };
  });
}
