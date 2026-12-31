// One encoded picture on the wire: `u8 flags | u32 LE capture time in ms | data`.
// The helper reads the first flag, to start a MoQ group at each key picture.

const HEADER_BYTES = 5;
const KEY = 1;
/** The frame kind of video on the port to the helper, `FRAME_KIND.video` in main. */
export const VIDEO_KIND = 3;

export interface Picture {
  key: boolean;
  timeMs: number;
  data: Uint8Array;
}

export function encodePicture({ key, timeMs, data }: Picture): Uint8Array {
  const out = new Uint8Array(HEADER_BYTES + data.byteLength);
  out[0] = key ? KEY : 0;
  new DataView(out.buffer).setUint32(1, timeMs, true);
  out.set(data, HEADER_BYTES);
  return out;
}

export function decodePicture(packet: Uint8Array): Picture | undefined {
  if (packet.byteLength <= HEADER_BYTES) return undefined;
  const view = new DataView(packet.buffer, packet.byteOffset, packet.byteLength);
  return {
    key: (packet[0] & KEY) !== 0,
    timeMs: view.getUint32(1, true),
    data: packet.subarray(HEADER_BYTES),
  };
}
