import { decodeHashFromBase64, encodeHashToBase64, type DnaHashB64 } from '@holochain/client';
import { get } from '@holochain-open-dev/stores';
import { notify, notifyError } from '@holochain-open-dev/elements';
import { msg } from '@lit/localize';
import {
  SERVICE_REGISTRY_ID,
  type AppletId,
  type ParentToAppletMessage,
  type ServiceDescription,
} from '@theweave/api';

import { liveFoyer } from '../groups/live-foyer.js';
import type { MossStore } from '../moss-store.js';
import { callForPort } from '../services/frame-call.js';
import { mossServices } from '../services/singletons.js';
import { getAllIframes } from '../utils.js';
import { GameCapture } from './game-capture.js';
import { LIVE_STREAM } from './live-signal.js';
import { LivestreamStore, type StreamSession } from './livestream-store.js';
import { StreamPlayer } from './stream-player.js';

const SERVICE = 'livestream';

/** Whether this build has the MoQ helper. Without it nobody can stream or watch here. */
export async function canLivestream(): Promise<boolean> {
  const services = await mossServices().call(SERVICE_REGISTRY_ID, 'describe');
  return (services as ServiceDescription[]).some(({ id }) => id === SERVICE);
}

/** The frame of a game's main view, which carries the game's id. */
const frameOf = (appletId: AppletId) => getAllIframes().find(({ id }) => id === appletId);

/** Livestreams over the signals of the party's foyer and the MoQ helper in main. */
export function createLivestreamStore(mossStore: MossStore): LivestreamStore<StreamPlayer> {
  const foyer = (group: DnaHashB64) =>
    liveFoyer((hash) => mossStore.groupStore(hash), decodeHashFromBase64(group));

  return new LivestreamStore({
    myPubKey: async (group) => encodeHashToBase64((await foyer(group)).client.myPubKey),
    send: async (group, content, to) =>
      (await foyer(group)).client.sendContent(LIVE_STREAM, content, to.map(decodeHashFromBase64)),
    onlinePeers: (group) => {
      const groupStores = get(mossStore.groupStores);
      if (groupStores.status !== 'complete') return [];
      const groupStore = groupStores.value.get(decodeHashFromBase64(group));
      if (!groupStore) return [];
      return Object.entries(get(groupStore.peerStatuses()) ?? {})
        .filter(([agent, { status }]) => status !== 'offline' && !groupStore.isAgentHidden(agent))
        .map(([agent]) => agent);
    },
    openSession: async (op, args) => {
      const { result, port } = await callForPort((callId) =>
        mossServices().call(SERVICE, op, args, callId),
      );
      return { ...(result as Omit<StreamSession, 'port'>), port };
    },
    call: (op, args) => mossServices().call(SERVICE, op, args),
    capture: async (appletId, onPacket, onEnd) => {
      const frame = frameOf(appletId);
      if (!frame) throw new Error('The game is not open');
      return GameCapture.start(frame, msg('Hidden from viewers'), onPacket, onEnd);
    },
    tellGame: (appletId, live) => {
      const message: ParentToAppletMessage = { type: 'livestream', live };
      const frame = frameOf(appletId);
      frame?.contentWindow?.postMessage(message, '*');
      return !!frame;
    },
    createPlayer: (codec, onFirstPicture) => new StreamPlayer(codec, onFirstPicture),
    onMyStreamEnded: (reason) => {
      if (reason) {
        console.error('[livestream] My stream ended:', reason);
        notifyError(msg('Your livestream stopped because of a problem.'));
      } else {
        notify(msg('Your livestream ended because the game was closed.'));
      }
    },
    newId: () => crypto.randomUUID().replaceAll('-', ''),
    now: () => Date.now(),
  });
}
