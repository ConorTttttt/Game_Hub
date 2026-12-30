import { joinParty, toPubKey, type PlayerId } from '@game-hub/peerkit';
import { WeaveClient } from '@theweave/api';
import type { Link } from './game/link';

/** Connects to the players of the party who have the game open. */
export async function connectToParty(): Promise<{ link: Link; leave: () => Promise<void> }> {
  const weave = await WeaveClient.connect();
  if (weave.renderInfo.type !== 'applet-view') throw new Error('Open the game from your party');
  const { profilesClient } = weave.renderInfo;
  const party = await joinParty(weave, profilesClient.client.myPubKey);

  const names = new Map<PlayerId, string>();
  const readName = async (player: PlayerId): Promise<void> => {
    if (names.has(player)) return;
    const profile = await profilesClient.getAgentProfile(toPubKey(player));
    if (profile) names.set(player, profile.entry.nickname);
  };
  // A name may not have arrived on this computer yet. Until then the player's own word counts.
  const readNames = (): void => {
    for (const player of [party.me, ...party.players])
      readName(player).catch((e) => console.warn('Could not read the name of a player', e));
  };
  await readName(party.me).catch(() => {});
  party.onPlayers(readNames);
  const timer = setInterval(readNames, 5000);

  return {
    link: {
      get me() {
        return { id: party.me, name: names.get(party.me) ?? '' };
      },
      peers: () => party.players.map((id) => ({ id, name: names.get(id) ?? '' })),
      send: (to, data) => void party.send(data, to),
      onMessage: (callback) => void party.onMessage(callback),
    },
    leave: () => {
      clearInterval(timer);
      return party.leave();
    },
  };
}
