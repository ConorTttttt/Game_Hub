import type { AudioDevice } from './audio-devices.js';
import { captureMicrophone } from './microphone.js';
import { VoiceMixer } from './voice-mixer.js';

/** Long enough for a sentence. */
export const RECORDING_MS = 4000;
const LEVEL_POLL_MS = 50;

export type MicTestPhase = 'recording' | 'playing';

/**
 * Records a few seconds as the others would hear them and plays them back. Played
 * back live, a speaker next to the microphone would whistle.
 */
export class MicTest {
  private readonly mixer = new VoiceMixer();
  private track: MediaStreamTrack | undefined;
  private stopped = false;

  constructor(
    private readonly devices: { microphone?: AudioDevice; speaker?: AudioDevice },
    private readonly onChange: (phase: MicTestPhase, level: number) => void,
  ) {}

  async run(): Promise<void> {
    try {
      await this.mixer.setSpeaker(this.devices.speaker);
      const track = await captureMicrophone(this.devices.microphone);
      this.track = track;
      if (this.stopped) return;
      const recording = await this.record(track);
      this.releaseMicrophone();
      if (this.stopped) return;
      this.onChange('playing', 0);
      await this.mixer.playRecording(recording);
    } finally {
      this.stop();
    }
  }

  stop(): void {
    this.releaseMicrophone();
    if (this.stopped) return;
    this.stopped = true;
    void this.mixer.close();
  }

  private releaseMicrophone(): void {
    this.track?.stop();
    this.track = undefined;
  }

  private async record(track: MediaStreamTrack): Promise<Blob> {
    const stream = new MediaStream([track]);
    const channel = this.mixer.measure(stream);
    const recorder = new MediaRecorder(stream);
    const parts: Blob[] = [];
    recorder.ondataavailable = ({ data }) => parts.push(data);
    // It also ends when the track does, for example because the device is unplugged.
    const ended = new Promise<void>((resolve) => (recorder.onstop = () => resolve()));
    recorder.start();
    const levels = setInterval(() => this.onChange('recording', channel.level()), LEVEL_POLL_MS);
    const timer = setTimeout(() => recorder.stop(), RECORDING_MS);
    await ended;
    clearInterval(levels);
    clearTimeout(timer);
    channel.close();
    return new Blob(parts, { type: recorder.mimeType });
  }
}
