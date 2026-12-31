import { microphoneIdFor, type AudioDevice } from './audio-devices.js';

export type MicMode = 'open' | 'push-to-talk';

/**
 * My microphone in voice. It is off until I turn it on, and off means that the
 * device is released. With push-to-talk the device stays open between presses,
 * because opening it would cut off the first word, but the track sends silence.
 */
export class Microphone {
  error: string | undefined;
  private track: MediaStreamTrack | undefined;
  private wanted = false;
  /** Counts the attempts to open a device: only the newest one may be used. */
  private attempt = 0;
  private held = false;
  private mode: MicMode = 'open';
  private readonly listeners = new Set<(track: MediaStreamTrack | null) => void>();

  constructor(
    private readonly capture: () => Promise<MediaStreamTrack>,
    private readonly onChange: () => void,
  ) {}

  get isOn(): boolean {
    return this.track !== undefined;
  }

  /** Whether the others can hear me now. */
  get isLive(): boolean {
    return this.track?.enabled ?? false;
  }

  get currentTrack(): MediaStreamTrack | null {
    return this.track ?? null;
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
    if (!this.track) return;
    this.release();
    this.use(undefined);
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
    let track: MediaStreamTrack;
    try {
      track = await this.capture();
    } catch (e) {
      if (attempt !== this.attempt) return;
      this.wanted = this.isOn;
      this.error = e instanceof Error ? e.message : String(e);
      this.onChange();
      return;
    }
    // The person can turn it off, or choose another device, while this one opens.
    if (attempt !== this.attempt) {
      track.stop();
      return;
    }
    track.onended = () => {
      if (this.track === track) this.turnOff();
    };
    this.release();
    this.use(track);
  }

  private release(): void {
    if (!this.track) return;
    this.track.onended = null;
    this.track.stop();
  }

  private use(track: MediaStreamTrack | undefined): void {
    this.track = track;
    this.applyMode();
    for (const listener of this.listeners) listener(track ?? null);
  }

  private applyMode(): void {
    if (this.track) this.track.enabled = this.mode === 'open' || this.held;
    this.onChange();
  }
}

/** Opens the chosen microphone, or the default one of the system if it is not plugged in. */
export async function captureMicrophone(
  device: AudioDevice | undefined,
): Promise<MediaStreamTrack> {
  const deviceId = await microphoneIdFor(device);
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      // `ideal` is not enough: Chromium then still opens the default one.
      ...(deviceId && { deviceId: { exact: deviceId } }),
    },
  });
  const track = stream.getAudioTracks()[0];
  if (!track) throw new Error('No microphone found');
  return track;
}
