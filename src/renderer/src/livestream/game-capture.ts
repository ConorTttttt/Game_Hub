import type { ViewArea } from '@theweave/api';

import { STREAM_CODECS, type StreamCodec } from './live-signal.js';
import { encodePicture } from './packet.js';
import { SecretAreas } from './secret-areas.js';

export const MAX_WIDTH = 1280;
export const MAX_HEIGHT = 720;
const FRAME_RATE = 30;
const BITRATE = 2_500_000;
/** A viewer who joins or falls behind starts at a key picture. */
const KEY_EVERY_MS = 2000;
/** A game that stands still is still sent this often, so that new viewers see it. */
const REPEAT_MS = 1000;
/** Gives the game's report about a picture time to arrive before the picture is sent. */
const HOLD_MS = 150;
const MAX_HELD = 6;
const COVER_COLOR = '#161a26'; // color-check-ignore: painted into the video

/** The parts of Element Capture that TypeScript does not know yet. */
declare const RestrictionTarget: { fromElement(element: Element): Promise<object> };
type RestrictableTrack = MediaStreamTrack & { restrictTo(target: object): Promise<void> };
declare class MediaStreamTrackProcessor {
  constructor(init: { track: MediaStreamTrack });
  readonly readable: ReadableStream<VideoFrame>;
}

/** The size to send a picture in: as it is if it fits, with the even sides that encoders need. */
export function streamSize(width: number, height: number): { width: number; height: number } {
  const scale = Math.min(1, MAX_WIDTH / width, MAX_HEIGHT / height);
  const even = (n: number) => Math.max(2, Math.floor((n * scale) / 2) * 2);
  return { width: even(width), height: even(height) };
}

const encoderConfig = (
  codec: StreamCodec,
  size: { width: number; height: number },
): VideoEncoderConfig => ({
  codec,
  ...size,
  bitrate: BITRATE,
  framerate: FRAME_RATE,
  latencyMode: 'realtime',
  // Each key picture carries all that a decoder needs.
  ...(codec.startsWith('avc1') ? { avc: { format: 'annexb' as const } } : {}),
});

async function chooseCodec(): Promise<StreamCodec> {
  for (const codec of STREAM_CODECS) {
    const config = encoderConfig(codec, { width: MAX_WIDTH, height: MAX_HEIGHT });
    if ((await VideoEncoder.isConfigSupported(config)).supported) return codec;
  }
  throw new Error('This computer cannot encode video');
}

/**
 * Films the frame of one game, and nothing around or above it. What the game
 * marked as secret is covered before a picture is encoded, so it never leaves
 * this computer.
 */
export class GameCapture {
  private readonly secrets = new SecretAreas();
  /** The newest picture as the player sees it. */
  private readonly seen = new OffscreenCanvas(2, 2);
  private readonly shown = new OffscreenCanvas(2, 2);
  private readonly encoder: VideoEncoder;
  private readonly held: VideoFrame[] = [];
  private readonly repeat: ReturnType<typeof setInterval>;
  private configured = '';
  private hasPicture = false;
  private lastSent = 0;
  private lastKey = 0;
  private stopped = false;

  /** Must run right after the person's click: the browser asks for one. */
  static async start(
    game: HTMLIFrameElement,
    coverLabel: string,
    onPacket: (packet: Uint8Array) => void,
    onEnd: (reason?: string) => void,
  ): Promise<GameCapture> {
    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: FRAME_RATE },
      audio: false,
      preferCurrentTab: true,
    } as DisplayMediaStreamOptions);
    const track = stream.getVideoTracks()[0] as RestrictableTrack;
    try {
      // Only an element with a stacking context of its own can be filmed alone.
      game.style.isolation = 'isolate';
      const target = await RestrictionTarget.fromElement(game);
      // The restriction takes effect only while something reads the track.
      // These first pictures show the whole window, so they are thrown away.
      const discard = new MediaStreamTrackProcessor({ track }).readable.getReader();
      void (async () => {
        for (let r = await discard.read(); !r.done; r = await discard.read()) r.value.close();
      })();
      await track.restrictTo(target);
      const pictures = new MediaStreamTrackProcessor({ track }).readable.getReader();
      await discard.cancel();
      return new GameCapture(track, await chooseCodec(), pictures, coverLabel, onPacket, onEnd);
    } catch (e) {
      track.stop();
      throw e;
    }
  }

  private constructor(
    private readonly track: MediaStreamTrack,
    readonly codec: StreamCodec,
    private readonly pictures: ReadableStreamDefaultReader<VideoFrame>,
    private readonly coverLabel: string,
    onPacket: (packet: Uint8Array) => void,
    private readonly onEnd: (reason?: string) => void,
  ) {
    this.encoder = new VideoEncoder({
      output: (chunk) => {
        const data = new Uint8Array(chunk.byteLength);
        chunk.copyTo(data);
        const timeMs = Math.round(chunk.timestamp / 1000) >>> 0;
        onPacket(encodePicture({ key: chunk.type === 'key', timeMs, data }));
      },
      error: (e) => this.end(e.message),
    });
    this.repeat = setInterval(() => {
      if (performance.now() - this.lastSent >= REPEAT_MS * 0.9) this.send();
    }, REPEAT_MS);
    void this.read();
  }

  takeSecrets(areas: ViewArea[]): void {
    this.secrets.take(areas, performance.now());
  }

  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    clearInterval(this.repeat);
    this.track.stop();
    this.held.splice(0).forEach((f) => f.close());
    if (this.encoder.state !== 'closed') this.encoder.close();
  }

  private end(reason?: string): void {
    if (this.stopped) return;
    this.stop();
    this.onEnd(reason);
  }

  private async read(): Promise<void> {
    try {
      for (let r = await this.pictures.read(); !r.done; r = await this.pictures.read()) {
        this.hold(r.value);
      }
      this.end();
    } catch (e) {
      this.end(e instanceof Error ? e.message : String(e));
    }
  }

  private hold(picture: VideoFrame): void {
    if (this.stopped) return picture.close();
    this.held.push(picture);
    // The browser has few pictures to give out; without this it runs out of them.
    if (this.held.length > MAX_HELD) this.held.shift()!.close();
    setTimeout(() => {
      const index = this.held.indexOf(picture);
      if (index < 0) return;
      this.held.splice(0, index + 1).forEach((f) => f !== picture && f.close());
      const { width, height } = streamSize(picture.displayWidth, picture.displayHeight);
      if (this.seen.width !== width || this.seen.height !== height) {
        this.seen.width = width;
        this.seen.height = height;
      }
      this.seen.getContext('2d')!.drawImage(picture, 0, 0, width, height);
      picture.close();
      this.hasPicture = true;
      this.send();
    }, HOLD_MS);
  }

  private send(): void {
    const now = performance.now();
    const secrets = this.secrets.at(now);
    if (this.stopped || !this.hasPicture || !secrets) return;
    // A slow encoder skips pictures instead of falling behind.
    if (this.encoder.encodeQueueSize > 2) return;
    this.paint(secrets);
    const { width, height } = this.shown;
    const size = `${width}x${height}`;
    const resized = size !== this.configured;
    if (resized) {
      this.encoder.configure(encoderConfig(this.codec, { width, height }));
      this.configured = size;
    }
    const keyFrame = resized || now - this.lastKey >= KEY_EVERY_MS;
    if (keyFrame) this.lastKey = now;
    this.lastSent = now;
    const frame = new VideoFrame(this.shown, { timestamp: Date.now() * 1000 });
    this.encoder.encode(frame, { keyFrame });
    frame.close();
  }

  /** Puts the picture without its secrets on the canvas that is encoded. */
  private paint(secrets: ViewArea[]): void {
    const { width, height } = this.seen;
    if (this.shown.width !== width) this.shown.width = width;
    if (this.shown.height !== height) this.shown.height = height;
    const canvas = this.shown.getContext('2d')!;
    canvas.drawImage(this.seen, 0, 0);
    for (const area of secrets) {
      const [x, y] = [area.x * width, area.y * height];
      const [w, h] = [area.width * width, area.height * height];
      canvas.fillStyle = COVER_COLOR;
      canvas.fillRect(x, y, w, h);
      canvas.fillStyle = 'white'; // color-check-ignore: painted into the video
      canvas.font = '14px sans-serif';
      canvas.textAlign = 'center';
      canvas.fillText(this.coverLabel, x + w / 2, y + h / 2, w);
    }
  }
}
