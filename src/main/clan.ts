import {
  decodeHashFromBase64,
  encodeHashToBase64,
  type AdminWebsocket,
  type AgentPubKeyB64,
  type InstalledAppId,
} from '@holochain/client';
import { randomBytes } from 'crypto';

const CLAN_APP_PREFIX = 'clan#';

/** What it takes to join a clan. Only sent to a player who was let in. */
export type ClanKeys = {
  networkSeed: string;
  leader: AgentPubKeyB64;
  /** My key in this clan. */
  member: AgentPubKeyB64;
  /** The signed admission as the clan's network checks it, in base64. None for the leader. */
  admission: string | undefined;
};

type ClanAdmin = Pick<
  AdminWebsocket,
  'listApps' | 'generateAgentPubKey' | 'installApp' | 'enableApp' | 'uninstallApp'
>;

/** Every clan gets a key of its own, so that nobody outside recognizes a member by it. */
export async function newClanKey(admin: ClanAdmin): Promise<AgentPubKeyB64> {
  return encodeHashToBase64(await admin.generateAgentPubKey());
}

/** Whoever knows the seed finds the network, so it has to be impossible to guess. */
export const newClanSeed = (): string => randomBytes(32).toString('base64url');

export async function installClan(
  admin: ClanAdmin,
  happPath: string,
  { networkSeed, leader, member, admission }: ClanKeys,
): Promise<InstalledAppId> {
  const appId = `${CLAN_APP_PREFIX}${member}`;
  await admin.installApp({
    source: { type: 'path', value: happPath },
    installed_app_id: appId,
    agent_key: decodeHashFromBase64(member),
    network_seed: networkSeed,
    roles_settings: {
      clan: {
        type: 'provisioned',
        value: {
          modifiers: { properties: { leader } },
          membrane_proof: admission ? Buffer.from(admission, 'base64') : undefined,
        },
      },
    },
  });
  await admin.enableApp({ installed_app_id: appId });
  return appId;
}

/** Removes a clan and everything that this computer kept of it. */
export async function uninstallClan(admin: ClanAdmin, appId: InstalledAppId): Promise<void> {
  if (!appId.startsWith(CLAN_APP_PREFIX)) throw new Error('This is not a clan.');
  const apps = await admin.listApps({});
  if (apps.some((app) => app.installed_app_id === appId)) {
    await admin.uninstallApp({ installed_app_id: appId });
  }
}
