/** RMS level above which someone counts as talking. */
const TALKING_LEVEL = 0.02;
/** Bridges the short pauses between words, so that the display does not flicker. */
const TALKING_HOLD_MS = 400;
/** Long enough (85 ms at 48 kHz) that polling every 100 ms misses almost nothing. */
const LEVEL_SAMPLES = 4096;

export interface MixerChannel {
  isTalking(): boolean;
  close(): void;
}

/** Plays the voices of the others and measures who is talking. */
export class VoiceMixer {
  private readonly context = new AudioContext();
  private readonly output = this.context.createGain();
  private readonly samples = new Float32Array(LEVEL_SAMPLES);

  constructor() {
    this.output.connect(this.context.destination);
    void this.context.resume();
  }

  setDeafened(deafened: boolean): void {
    this.output.gain.value = deafened ? 0 : 1;
  }

  play(stream: MediaStream): MixerChannel {
    // Chromium feeds a remote WebRTC stream into Web Audio only while a media
    // element plays it too, so a muted one does.
    const sink = new Audio();
    sink.muted = true;
    sink.srcObject = stream;
    sink.play().catch((e) => console.warn('[voice] Playing a voice failed', e));
    const channel = this.measure(stream, this.output);
    return {
      isTalking: channel.isTalking,
      close: () => {
        channel.close();
        sink.srcObject = null;
      },
    };
  }

  /** Measures a stream, and plays it if there is an output. */
  measure(stream: MediaStream, output?: AudioNode): MixerChannel {
    const source = this.context.createMediaStreamSource(stream);
    const analyser = this.context.createAnalyser();
    analyser.fftSize = this.samples.length;
    source.connect(analyser);
    if (output) source.connect(output);
    let loudAt = -Infinity;
    const level = () => {
      analyser.getFloatTimeDomainData(this.samples);
      const sum = this.samples.reduce((acc, x) => acc + x * x, 0);
      return Math.sqrt(sum / this.samples.length);
    };
    return {
      isTalking: () => {
        const now = performance.now();
        if (level() > TALKING_LEVEL) loudAt = now;
        return now - loudAt < TALKING_HOLD_MS;
      },
      close: () => source.disconnect(),
    };
  }

  async close(): Promise<void> {
    await this.context.close();
  }
}
