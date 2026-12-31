import { sinkIdFor, type AudioDevice } from './audio-devices.js';

declare global {
  /** Chromium has these, but the DOM types of TypeScript do not yet. */
  interface AudioContext {
    readonly sinkId: string;
    setSinkId(sinkId: string): Promise<void>;
  }
}

/** RMS level above which someone counts as talking. */
const TALKING_LEVEL = 0.02;
/** Bridges the short pauses between words, so that the display does not flicker. */
const TALKING_HOLD_MS = 400;
/** Long enough (85 ms at 48 kHz) that polling every 100 ms misses almost nothing. */
const LEVEL_SAMPLES = 4096;

export interface MixerChannel {
  /** How loud it is now (RMS, from 0 to 1). */
  level(): number;
  isTalking(): boolean;
  close(): void;
}

export interface VoiceChannel extends MixerChannel {
  setVolume(volume: number): void;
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

  /** Plays on the chosen speaker, or on the default one while it is not plugged in. */
  async setSpeaker(speaker: AudioDevice | undefined): Promise<void> {
    const sinkId = await sinkIdFor(speaker);
    if (this.context.state === 'closed' || this.context.sinkId === sinkId) return;
    await this.context.setSinkId(sinkId);
  }

  play(stream: MediaStream, volume: number): VoiceChannel {
    // Chromium feeds a remote WebRTC stream into Web Audio only while a media
    // element plays it too, so a muted one does.
    const sink = new Audio();
    sink.muted = true;
    sink.srcObject = stream;
    sink.play().catch((e) => console.warn('[voice] Playing a voice failed', e));
    const gain = this.context.createGain();
    gain.gain.value = volume;
    gain.connect(this.output);
    // Measured before the volume, so that a member I turned down still shows as talking.
    const channel = this.measure(stream, gain);
    return {
      level: channel.level,
      isTalking: channel.isTalking,
      setVolume: (v) => {
        gain.gain.value = v;
      },
      close: () => {
        channel.close();
        gain.disconnect();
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
      level,
      isTalking: () => {
        const now = performance.now();
        if (level() > TALKING_LEVEL) loudAt = now;
        return now - loudAt < TALKING_HOLD_MS;
      },
      close: () => source.disconnect(),
    };
  }

  /** Resolves once the recording was played to its end, or the mixer was closed. */
  async playRecording(recording: Blob): Promise<void> {
    const source = this.context.createBufferSource();
    source.buffer = await this.context.decodeAudioData(await recording.arrayBuffer());
    if (this.context.state === 'closed') return;
    source.connect(this.output);
    await new Promise<void>((resolve) => {
      source.onended = () => resolve();
      this.context.onstatechange = () => {
        if (this.context.state === 'closed') resolve();
      };
      source.start();
    });
  }

  async close(): Promise<void> {
    await this.context.close();
  }
}
