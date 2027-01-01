import type { AdminWebsocket, InstalledAppId } from '@holochain/client';

/** Everyone with the same seed and the same ironhold-records.happ shares one set of results. */
const RECORDS_NETWORK_SEED = 'ironhold-records-1';
export const RECORDS_APP_ID: InstalledAppId = `records#${RECORDS_NETWORK_SEED}`;

type RecordsAdmin = Pick<
  AdminWebsocket,
  'listApps' | 'generateAgentPubKey' | 'installApp' | 'enableApp' | 'disableApp'
>;

/**
 * Starts the network that keeps the signed results of Ironhold, once for this computer, so
 * that a record goes along from party to party. It has a key of its own, because everybody
 * in it can read the results and should not recognize a player from elsewhere by the key.
 */
export async function joinRecords(admin: RecordsAdmin, happPath: string): Promise<InstalledAppId> {
  const apps = await admin.listApps({});
  if (!apps.some((app) => app.installed_app_id === RECORDS_APP_ID)) {
    await admin.installApp({
      source: { type: 'path', value: happPath },
      installed_app_id: RECORDS_APP_ID,
      agent_key: await admin.generateAgentPubKey(),
      network_seed: RECORDS_NETWORK_SEED,
    });
  }
  await admin.enableApp({ installed_app_id: RECORDS_APP_ID });
  return RECORDS_APP_ID;
}

/** Stops the network but keeps it. Without its key, the player's record would be lost. */
export async function leaveRecords(admin: RecordsAdmin): Promise<void> {
  const apps = await admin.listApps({});
  if (apps.some((app) => app.installed_app_id === RECORDS_APP_ID)) {
    await admin.disableApp({ installed_app_id: RECORDS_APP_ID });
  }
}
