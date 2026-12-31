import { FRAME_KIND, MAX_FRAME_BYTES } from './frames';

/** Fits one QUIC packet on any path, so an unreliable packet is never split. */
export const MAX_UNRELIABLE_BYTES = 1024;
export const MAX_RELIABLE_BYTES = 4096;

/** What one session may send: enough for 8 players at 60 Hz, with room for bursts. */
export const PACKETS_PER_SECOND = 1000;
export const BYTES_PER_SECOND = 1_000_000;

/** What a livestream may send: 60 pictures a second, and well above its bitrate for key frames. */
export const VIDEO_BUDGET = { packets: 90, bytes: 4_000_000 };
export const MAX_VIDEO_BYTES = MAX_FRAME_BYTES - 1024;

export interface GamePacket {
  kind: number;
  body: Uint8Array;
}

/** The packet a game posted, or the reason it is refused. */
export function checkGamePacket(data: unknown): GamePacket | string {
  if (!Array.isArray(data) || data.length !== 2 || !(data[1] instanceof Uint8Array)) {
    return 'A packet is [kind, Uint8Array]';
  }
  const [kind, body] = data as [unknown, Uint8Array];
  if (kind !== FRAME_KIND.unreliable && kind !== FRAME_KIND.reliable) return 'Unknown packet kind';
  const max = kind === FRAME_KIND.unreliable ? MAX_UNRELIABLE_BYTES : MAX_RELIABLE_BYTES;
  if (body.byteLength > max) return `The packet has ${body.byteLength} bytes; the limit is ${max}`;
  return { kind, body };
}

/** The encoded picture that the hub's own livestream posted, or the reason it is refused. */
export function checkVideoPacket(data: unknown): GamePacket | string {
  if (!Array.isArray(data) || data.length !== 2 || !(data[1] instanceof Uint8Array)) {
    return 'A packet is [kind, Uint8Array]';
  }
  const [kind, body] = data as [unknown, Uint8Array];
  if (kind !== FRAME_KIND.video) return 'A livestream sends only video';
  if (body.byteLength > MAX_VIDEO_BYTES) return `The picture has ${body.byteLength} bytes`;
  return { kind, body };
}

/** A token bucket over packets and bytes that allows one second of burst. */
export class PacketBudget {
  private packets: number;
  private bytes: number;
  private last: number;

  constructor(
    private readonly nowMs: () => number,
    private readonly limit = { packets: PACKETS_PER_SECOND, bytes: BYTES_PER_SECOND },
  ) {
    this.packets = limit.packets;
    this.bytes = limit.bytes;
    this.last = nowMs();
  }

  take(bytes: number): boolean {
    const now = this.nowMs();
    const seconds = (now - this.last) / 1000;
    this.last = now;
    this.packets = Math.min(this.limit.packets, this.packets + seconds * this.limit.packets);
    this.bytes = Math.min(this.limit.bytes, this.bytes + seconds * this.limit.bytes);
    if (this.packets < 1 || this.bytes < bytes) return false;
    this.packets -= 1;
    this.bytes -= bytes;
    return true;
  }
}
