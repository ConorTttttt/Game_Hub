import type { StreamCodec } from './live-signal.js';
import { decodePicture } from './packet.js';

/** Decodes a stream and hands each picture to whoever shows it at the time. */
export class StreamPlayer {
  private decoder: VideoDecoder | undefined;
  private screen: HTMLCanvasElement | undefined;
  /** Pictures shown, and how long the last one took from the streamer's capture. */
  readonly stats = { pictures: 0, delayMs: 0 };

  constructor(
    private readonly codec: StreamCodec,
    private readonly onFirstPicture: () => void,
  ) {}

  showOn(screen: HTMLCanvasElement | undefined): void {
    this.screen = screen;
  }

  take(packet: Uint8Array): void {
    const picture = decodePicture(packet);
    if (!picture) return;
    if (this.decoder?.state !== 'configured') {
      if (!picture.key) return;
      this.decoder = new VideoDecoder({
        output: (frame) => this.show(frame),
        // A closed decoder is replaced at the next key picture.
        error: (e) => console.warn('[livestream] Decoding failed', e),
      });
      this.decoder.configure({ codec: this.codec, optimizeForLatency: true });
    }
    this.decoder.decode(
      new EncodedVideoChunk({
        type: picture.key ? 'key' : 'delta',
        timestamp: picture.timeMs * 1000,
        data: picture.data,
      }),
    );
  }

  close(): void {
    if (this.decoder && this.decoder.state !== 'closed') this.decoder.close();
    this.decoder = undefined;
  }

  private show(frame: VideoFrame): void {
    if (this.screen) {
      if (this.screen.width !== frame.displayWidth) this.screen.width = frame.displayWidth;
      if (this.screen.height !== frame.displayHeight) this.screen.height = frame.displayHeight;
      this.screen.getContext('2d')!.drawImage(frame, 0, 0);
    }
    this.stats.delayMs = ((Date.now() >>> 0) - frame.timestamp / 1000) | 0;
    frame.close();
    if (this.stats.pictures++ === 0) this.onFirstPicture();
  }
}
