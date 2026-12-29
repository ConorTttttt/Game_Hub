import type { MicMode } from './microphone.js';

export interface VoiceSettings {
  micMode: MicMode;
  /** The `KeyboardEvent.code` of the push-to-talk key. */
  pushToTalkKey: string;
}

export const DEFAULT_VOICE_SETTINGS: VoiceSettings = {
  micMode: 'open',
  pushToTalkKey: 'Backquote',
};
