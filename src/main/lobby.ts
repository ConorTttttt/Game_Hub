import type { AdminWebsocket, InstalledAppId } from '@holochain/client';

/** Everyone with the same seed and the same lobby.happ is in the same lobby. */
const LOBBY_NETWORK_SEED = 'game-hub-lobby-1';
export const LOBBY_APP_ID: InstalledAppId = `lobby#${LOBBY_NETWORK_SEED}`;

type LobbyAdmin = Pick<
  AdminWebsocket,
  'listApps' | 'generateAgentPubKey' | 'installApp' | 'enableApp' | 'disableApp'
>;

/**
 * Installs the lobby on the first visit and starts it. The lobby gets a key of its
 * own, because the key of the parties would let strangers recognize a member.
 */
export async function joinLobby(admin: LobbyAdmin, happPath: string): Promise<InstalledAppId> {
  const apps = await admin.listApps({});
  if (!apps.some((app) => app.installed_app_id === LOBBY_APP_ID)) {
    await admin.installApp({
      source: { type: 'path', value: happPath },
      installed_app_id: LOBBY_APP_ID,
      agent_key: await admin.generateAgentPubKey(),
      network_seed: LOBBY_NETWORK_SEED,
    });
  }
  await admin.enableApp({ installed_app_id: LOBBY_APP_ID });
  return LOBBY_APP_ID;
}

/** Stops the lobby but keeps it, so that the next visit is quick. */
export async function leaveLobby(admin: LobbyAdmin): Promise<void> {
  const apps = await admin.listApps({});
  if (apps.some((app) => app.installed_app_id === LOBBY_APP_ID)) {
    await admin.disableApp({ installed_app_id: LOBBY_APP_ID });
  }
}
