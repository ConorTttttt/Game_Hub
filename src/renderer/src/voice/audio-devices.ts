/** A microphone or speaker. The label is kept to name it while it is not plugged in. */
export interface AudioDevice {
  id: string;
  label: string;
}

export interface AudioDevices {
  microphones: AudioDevice[];
  speakers: AudioDevice[];
}

/** Chromium lists the defaults of the system a second time under these names. */
const SYSTEM_ALIASES = ['', 'default', 'communications'];

export function audioDevices(all: ReadonlyArray<MediaDeviceInfo>): AudioDevices {
  const ofKind = (kind: MediaDeviceKind) =>
    all
      .filter((d) => d.kind === kind && !SYSTEM_ALIASES.includes(d.deviceId))
      .map(({ deviceId, label }) => ({ id: deviceId, label }));
  return { microphones: ofKind('audioinput'), speakers: ofKind('audiooutput') };
}

export async function listAudioDevices(): Promise<AudioDevices> {
  return audioDevices(await navigator.mediaDevices.enumerateDevices());
}

export function isPluggedIn(device: AudioDevice, devices: ReadonlyArray<AudioDevice>): boolean {
  return devices.some(({ id }) => id === device.id);
}

/** The microphone to open: the chosen one, or none for the default while it is not plugged in. */
export async function microphoneIdFor(
  microphone: AudioDevice | undefined,
): Promise<string | undefined> {
  if (!microphone) return undefined;
  const { microphones } = await listAudioDevices();
  return isPluggedIn(microphone, microphones) ? microphone.id : undefined;
}

/** The sink to play on: the chosen speaker, or the default one while it is not plugged in. */
export async function sinkIdFor(speaker: AudioDevice | undefined): Promise<string> {
  if (!speaker) return '';
  return isPluggedIn(speaker, (await listAudioDevices()).speakers) ? speaker.id : '';
}
