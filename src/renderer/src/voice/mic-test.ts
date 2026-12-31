import { captureMicrophone, type MicInput } from './microphone.js';
import { VoiceMixer } from './voice-mixer.js';
import type { VoiceSettings } from './voice-settings.js';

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
  private input: MicInput | undefined;
  private stopped = false;

  constructor(
    private readonly settings: VoiceSettings,
    private readonly onChange: (phase: MicTestPhase, level: number) => void,
  ) {}

  async run(): Promise<void> {
    try {
      await this.mixer.setSpeaker(this.settings.speaker);
      const input = await captureMicrophone(this.settings);
      this.input = input;
      if (this.stopped) return;
      const recording = await this.record(input);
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
    this.input?.close();
    this.input = undefined;
  }

  private async record(input: MicInput): Promise<Blob> {
    const stream = new MediaStream([input.track]);
    const channel = this.mixer.measure(stream);
    const recorder = new MediaRecorder(stream);
    const parts: Blob[] = [];
    recorder.ondataavailable = ({ data }) => parts.push(data);
    const ended = new Promise<void>((resolve) => (recorder.onstop = () => resolve()));
    const finish = () => {
      if (recorder.state !== 'inactive') recorder.stop();
    };
    input.onEnded(finish);
    recorder.start();
    const levels = setInterval(() => this.onChange('recording', channel.level()), LEVEL_POLL_MS);
    const timer = setTimeout(finish, RECORDING_MS);
    await ended;
    clearInterval(levels);
    clearTimeout(timer);
    channel.close();
    return new Blob(parts, { type: recorder.mimeType });
  }
}
