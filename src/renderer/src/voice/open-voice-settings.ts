/** Asks the main window to show the settings for the microphone and the speaker. */
export const VOICE_SETTINGS_EVENT = 'open-voice-settings';

export function openVoiceSettings() {
  window.dispatchEvent(new CustomEvent(VOICE_SETTINGS_EVENT));
}
