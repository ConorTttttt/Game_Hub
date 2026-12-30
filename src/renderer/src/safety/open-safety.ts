import type { SafetySubject } from './safety-store.js';

/** Asks the main window to show the dialog that blocks or reports a player. */
export const SAFETY_DIALOG_EVENT = 'open-safety-dialog';
/** Asks the main window to show the settings for blocked players, words and reports. */
export const SAFETY_SETTINGS_EVENT = 'open-safety-settings';

export function openSafetyDialog(subject: SafetySubject) {
  window.dispatchEvent(new CustomEvent<SafetySubject>(SAFETY_DIALOG_EVENT, { detail: subject }));
}

export function openSafetySettings() {
  window.dispatchEvent(new CustomEvent(SAFETY_SETTINGS_EVENT));
}
