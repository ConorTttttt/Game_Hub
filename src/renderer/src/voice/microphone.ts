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
    this.error = undefined;
    let track: MediaStreamTrack;
    try {
      track = await this.capture();
    } catch (e) {
      this.wanted = false;
      this.error = e instanceof Error ? e.message : String(e);
      this.onChange();
      return;
    }
    // The person can turn it off, and on again, while the device opens.
    if (!this.wanted || this.track) {
      track.stop();
      return;
    }
    track.onended = () => {
      if (this.track === track) this.turnOff();
    };
    this.use(track);
  }

  turnOff(): void {
    this.wanted = false;
    this.held = false;
    if (!this.track) return;
    this.track.onended = null;
    this.track.stop();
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

export async function captureMicrophone(): Promise<MediaStreamTrack> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  });
  const track = stream.getAudioTracks()[0];
  if (!track) throw new Error('No microphone found');
  return track;
}
