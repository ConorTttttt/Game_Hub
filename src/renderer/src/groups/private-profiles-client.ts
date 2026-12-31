import type { AgentPubKey } from '@holochain/client';
import { ProfilesClient } from '@holochain-open-dev/profiles';
import { withoutRemoteAvatar } from './remote-avatar.js';

/** Reads profiles without what would tell a member my IP address. */
export class PrivateProfilesClient extends ProfilesClient {
  async getAgentProfile(agentPubKey: AgentPubKey, local?: boolean) {
    const profile = await super.getAgentProfile(agentPubKey, local);
    return profile && withoutRemoteAvatar(profile);
  }
}
