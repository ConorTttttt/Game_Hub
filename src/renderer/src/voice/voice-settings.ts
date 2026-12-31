import type { AgentPubKeyB64 } from '@holochain/client';
import type { AudioDevice } from './audio-devices.js';
import type { MicMode } from './microphone.js';

export interface VoiceSettings {
  micMode: MicMode;
  /** The `KeyboardEvent.code` of the push-to-talk key. */
  pushToTalkKey: string;
  /** The chosen devices. Without one, the default of the system is used. */
  microphone?: AudioDevice;
  speaker?: AudioDevice;
  /** Whether typing, fans and other noise around me are filtered out. */
  noiseRemoval: boolean;
  /** How loud I hear each member. 1 is unchanged, and those are not listed. */
  volumes: Record<AgentPubKeyB64, number>;
}

export const DEFAULT_VOICE_SETTINGS: VoiceSettings = {
  micMode: 'open',
  pushToTalkKey: 'Backquote',
  noiseRemoval: true,
  volumes: {},
};

/** Enough to lift a quiet member, before a normal voice would distort badly. */
export const MAX_VOLUME = 2;

export function withVolume(
  volumes: VoiceSettings['volumes'],
  agent: AgentPubKeyB64,
  volume: number,
): VoiceSettings['volumes'] {
  const others = { ...volumes };
  delete others[agent];
  const allowed = Math.min(MAX_VOLUME, Math.max(0, volume));
  return allowed === 1 ? others : { ...others, [agent]: allowed };
}
