import { microphoneIdFor } from './audio-devices.js';
import type { VoiceSettings } from './voice-settings.js';

export type MicMode = 'open' | 'push-to-talk';

/** An open microphone. */
export interface MicInput {
  /** What the others hear. */
  track: MediaStreamTrack;
  /** Called when the device goes away by itself. */
  onEnded(listener: () => void): void;
  /** Releases the device. */
  close(): void;
}

/**
 * My microphone in voice. It is off until I turn it on, and off means that the
 * device is released. With push-to-talk the device stays open between presses,
 * because opening it would cut off the first word, but the track sends silence.
 */
export class Microphone {
  error: string | undefined;
  private input: MicInput | undefined;
  private wanted = false;
  /** Counts the attempts to open a device: only the newest one may be used. */
  private attempt = 0;
  private held = false;
  private mode: MicMode = 'open';
  private readonly listeners = new Set<(track: MediaStreamTrack | null) => void>();

  constructor(
    private readonly capture: () => Promise<MicInput>,
    private readonly onChange: () => void,
  ) {}

  get isOn(): boolean {
    return this.input !== undefined;
  }

  /** Whether the others can hear me now. */
  get isLive(): boolean {
    return this.input?.track.enabled ?? false;
  }

  get currentTrack(): MediaStreamTrack | null {
    return this.input?.track ?? null;
  }

  onTrack(listener: (track: MediaStreamTrack | null) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async turnOn(): Promise<void> {
    if (this.wanted) return;
    this.wanted = true;
    await this.open();
  }

  /** Moves to the device that is chosen now. Until it is open, the old one goes on. */
  async reopen(): Promise<void> {
    if (this.wanted) await this.open();
  }

  turnOff(): void {
    this.wanted = false;
    this.held = false;
    this.attempt++;
    if (this.input) this.use(undefined);
  }

  setMode(mode: MicMode): void {
    this.mode = mode;
    this.held = false;
    this.applyMode();
  }

  /** The push-to-talk key went down or up. */
  setHeld(held: boolean): void {
    if (this.held === held) return;
    this.held = held;
    this.applyMode();
  }

  private async open(): Promise<void> {
    const attempt = ++this.attempt;
    this.error = undefined;
    let input: MicInput;
    try {
      input = await this.capture();
    } catch (e) {
      if (attempt !== this.attempt) return;
      this.wanted = this.isOn;
      this.error = e instanceof Error ? e.message : String(e);
      this.onChange();
      return;
    }
    // The person can turn it off, or choose another device, while this one opens.
    if (attempt !== this.attempt) {
      input.close();
      return;
    }
    input.onEnded(() => {
      if (this.input === input) this.turnOff();
    });
    this.use(input);
  }

  private use(input: MicInput | undefined): void {
    const previous = this.input;
    this.input = input;
    this.applyMode();
    for (const listener of this.listeners) listener(input?.track ?? null);
    previous?.close();
  }

  private applyMode(): void {
    if (this.input) this.input.track.enabled = this.mode === 'open' || this.held;
    this.onChange();
  }
}

/** Opens the chosen microphone, or the default one of the system if it is not plugged in. */
export async function captureMicrophone(
  settings: Pick<VoiceSettings, 'microphone' | 'noiseRemoval'>,
): Promise<MicInput> {
  const deviceId = await microphoneIdFor(settings.microphone);
  if (!settings.noiseRemoval) return deviceInput(await openDevice(deviceId, true));
  // Chromium's own, milder noise suppression would only disturb the filter.
  const device = await openDevice(deviceId, false);
  try {
    const { filterNoise } = await import('./noise-filter.js');
    const { track, close } = await filterNoise(device);
    return {
      ...deviceInput(device),
      track,
      close: () => {
        close();
        device.stop();
      },
    };
  } catch (e) {
    console.warn('[voice] The noise filter does not work here', e);
    device.stop();
    return deviceInput(await openDevice(deviceId, true));
  }
}

function deviceInput(track: MediaStreamTrack): MicInput {
  return {
    track,
    onEnded: (listener) => track.addEventListener('ended', listener),
    close: () => track.stop(),
  };
}

async function openDevice(
  deviceId: string | undefined,
  noiseSuppression: boolean,
): Promise<MediaStreamTrack> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: true,
      noiseSuppression,
      autoGainControl: true,
      // `ideal` is not enough: Chromium then still opens the default one.
      ...(deviceId && { deviceId: { exact: deviceId } }),
    },
  });
  const track = stream.getAudioTracks()[0];
  if (!track) throw new Error('No microphone found');
  return track;
}
