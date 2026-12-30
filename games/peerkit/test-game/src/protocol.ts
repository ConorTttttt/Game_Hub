/** What the players send each other, as small binary messages. */
export type Message =
  | { type: 'line'; x0: number; y0: number; x1: number; y1: number }
  | { type: 'clear' }
  | { type: 'ping'; id: number }
  | { type: 'pong'; id: number };

const LINE = 1;
const CLEAR = 2;
const PING = 3;
const PONG = 4;

export function encodeMessage(message: Message): Uint8Array {
  switch (message.type) {
    case 'line': {
      const view = new DataView(new ArrayBuffer(17));
      view.setUint8(0, LINE);
      [message.x0, message.y0, message.x1, message.y1].forEach((v, i) =>
        view.setFloat32(1 + 4 * i, v),
      );
      return new Uint8Array(view.buffer);
    }
    case 'clear':
      return new Uint8Array([CLEAR]);
    default: {
      const view = new DataView(new ArrayBuffer(5));
      view.setUint8(0, message.type === 'ping' ? PING : PONG);
      view.setUint32(1, message.id);
      return new Uint8Array(view.buffer);
    }
  }
}

export function decodeMessage(data: Uint8Array): Message | undefined {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const kind = data[0];
  if (kind === LINE && data.length === 17) {
    const at = (i: number): number => view.getFloat32(1 + 4 * i);
    return { type: 'line', x0: at(0), y0: at(1), x1: at(2), y1: at(3) };
  }
  if (kind === CLEAR) return { type: 'clear' };
  if ((kind === PING || kind === PONG) && data.length === 5) {
    return { type: kind === PING ? 'ping' : 'pong', id: view.getUint32(1) };
  }
  return undefined;
}
