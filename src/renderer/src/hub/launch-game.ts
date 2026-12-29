import { decodeHashFromBase64, encodeHashToBase64, type DnaHashB64 } from '@holochain/client';
import { toPromise } from '@holochain-open-dev/stores';
import type { AppletHash } from '@theweave/api';
import { toolCompatibilityIdFromDistInfoString } from '@theweave/utils';
import type { MossStore } from '../moss-store.js';
import type { UnifiedToolEntry } from '../types.js';

/** The running copy of a game in a party, if there is one. */
export async function runningGameOfParty(
  mossStore: MossStore,
  game: UnifiedToolEntry,
  party: DnaHashB64,
): Promise<AppletHash | undefined> {
  const groupStore = await mossStore.groupStore(decodeHashFromBase64(party));
  if (!groupStore) return undefined;
  const ids = new Set([...game.versionBranches.values()].map((b) => b.toolCompatibilityId));
  for (const appletHash of await toPromise(groupStore.allMyRunningApplets)) {
    try {
      const { applet } = await toPromise(mossStore.appletStores.get(appletHash)!);
      if (ids.has(toolCompatibilityIdFromDistInfoString(applet.distribution_info))) {
        return appletHash;
      }
    } catch (e) {
      console.warn(`Skipped the Tool ${encodeHashToBase64(appletHash)}:`, e);
    }
  }
  return undefined;
}
