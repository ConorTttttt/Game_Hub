import { FRAME_KIND } from './frames';

/** Fits one QUIC packet on any path, so an unreliable packet is never split. */
export const MAX_UNRELIABLE_BYTES = 1024;
export const MAX_RELIABLE_BYTES = 4096;

/** What one session may send: enough for 8 players at 60 Hz, with room for bursts. */
export const PACKETS_PER_SECOND = 1000;
export const BYTES_PER_SECOND = 1_000_000;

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

/** A token bucket over packets and bytes that allows one second of burst. */
export class PacketBudget {
  private packets = PACKETS_PER_SECOND;
  private bytes = BYTES_PER_SECOND;
  private last: number;

  constructor(private readonly nowMs: () => number) {
    this.last = nowMs();
  }

  take(bytes: number): boolean {
    const now = this.nowMs();
    const seconds = (now - this.last) / 1000;
    this.last = now;
    this.packets = Math.min(PACKETS_PER_SECOND, this.packets + seconds * PACKETS_PER_SECOND);
    this.bytes = Math.min(BYTES_PER_SECOND, this.bytes + seconds * BYTES_PER_SECOND);
    if (this.packets < 1 || this.bytes < bytes) return false;
    this.packets -= 1;
    this.bytes -= bytes;
    return true;
  }
}
