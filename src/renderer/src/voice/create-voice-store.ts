import { decodeHashFromBase64, encodeHashToBase64, type DnaHash } from '@holochain/client';
import { get } from '@holochain-open-dev/stores';
import { liveFoyer } from '../groups/live-foyer.js';
import type { MossStore } from '../moss-store.js';
import { mossServices } from '../services/singletons.js';
import { VOICE_STREAM } from './voice-signal.js';
import { VoiceStore } from './voice-store.js';

/**
 * Voice over the signals of the group's foyer. The foyer zome tells the
 * receiver who called it, so a member cannot speak in the name of another one.
 */
export function createVoiceStore(mossStore: MossStore): VoiceStore {
  const foyer = (group: DnaHash) => liveFoyer((hash) => mossStore.groupStore(hash), group);
  return new VoiceStore({
    myPubKey: async (group) => encodeHashToBase64((await foyer(group)).client.myPubKey),
    send: async (group, content, to) =>
      (await foyer(group)).client.sendContent(VOICE_STREAM, content, to),
    onlinePeers: (group) => {
      const groupStores = get(mossStore.groupStores);
      if (groupStores.status !== 'complete') return [];
      const groupStore = groupStores.value.get(decodeHashFromBase64(group));
      return Object.entries((groupStore && get(groupStore.peerStatuses())) ?? {})
        .filter(([, { status }]) => status !== 'offline')
        .map(([agent]) => agent);
    },
    callService: (service, op, args) => mossServices().call(service, op, args),
    hidesAddress: async (group) => {
      if (!mossStore.isMatchWithStrangers(group)) return false;
      const { saved, lobbyRunning } = await window.electronAPI.getHideAddress();
      // Where the party itself shows the address, a voice call has nothing left to hide.
      return saved && lobbyRunning;
    },
    watchPushToTalkKey: (code) => {
      window.electronAPI
        .pushToTalkWatch(code)
        .catch((e) => console.warn('[voice] Watching the push-to-talk key failed', e));
    },
    loadSettings: () => mossStore.persistedStore.voiceSettings.value(),
    saveSettings: (settings) => mossStore.persistedStore.voiceSettings.set(settings),
  });
}
