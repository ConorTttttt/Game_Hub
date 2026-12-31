// The framing that the realtime helper speaks on its standard streams:
// `u32 LE length | u8 kind | u32 LE session | body`. The Rust side is
// services/realtime-helper/src/frame.rs.

const LENGTH_BYTES = 4;
const HEADER_BYTES = 5;
/** Fits a key frame of a livestream. */
export const MAX_FRAME_BYTES = 1024 * 1024;

export const FRAME_KIND = { control: 0, unreliable: 1, reliable: 2, video: 3 } as const;
export type FrameKind = (typeof FRAME_KIND)[keyof typeof FRAME_KIND];

export interface Frame {
  kind: number;
  session: number;
  /** A view into the received chunk; copy it before keeping it. */
  body: Uint8Array;
}

export function encodeFrame(kind: FrameKind, session: number, body: Uint8Array): Buffer {
  const out = Buffer.allocUnsafe(LENGTH_BYTES + HEADER_BYTES + body.byteLength);
  out.writeUInt32LE(HEADER_BYTES + body.byteLength, 0);
  out.writeUInt8(kind, 4);
  out.writeUInt32LE(session, 5);
  out.set(body, LENGTH_BYTES + HEADER_BYTES);
  return out;
}

/** Splits a byte stream into frames. Throws on a length no helper sends. */
export function createFrameReader(onFrame: (frame: Frame) => void): (chunk: Buffer) => void {
  let rest: Buffer = Buffer.alloc(0);
  return (chunk) => {
    rest = rest.length > 0 ? Buffer.concat([rest, chunk]) : chunk;
    while (rest.length >= LENGTH_BYTES) {
      const length = rest.readUInt32LE(0);
      if (length < HEADER_BYTES || length > MAX_FRAME_BYTES) {
        throw new Error(`Bad frame length ${length}`);
      }
      const end = LENGTH_BYTES + length;
      if (rest.length < end) return;
      onFrame({
        kind: rest.readUInt8(4),
        session: rest.readUInt32LE(5),
        body: rest.subarray(LENGTH_BYTES + HEADER_BYTES, end),
      });
      rest = rest.subarray(end);
    }
  };
}
