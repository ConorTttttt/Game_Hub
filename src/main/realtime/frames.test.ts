import { describe, expect, it } from 'vitest';

import { createFrameReader, encodeFrame, FRAME_KIND } from './frames';

const collect = () => {
  const got: Array<[number, number, string]> = [];
  const read = createFrameReader((f) =>
    got.push([f.kind, f.session, Buffer.from(f.body).toString()]),
  );
  return { got, read };
};

describe('frames', () => {
  it('reads frames however the stream is cut', () => {
    const bytes = Buffer.concat([
      encodeFrame(FRAME_KIND.control, 0, Buffer.from('{}')),
      encodeFrame(FRAME_KIND.unreliable, 7, Buffer.from('hello')),
      encodeFrame(FRAME_KIND.reliable, 70000, Buffer.alloc(0)),
    ]);
    const expected = [
      [0, 0, '{}'],
      [1, 7, 'hello'],
      [2, 70000, ''],
    ];
    for (const size of [1, 3, bytes.length]) {
      const { got, read } = collect();
      for (let i = 0; i < bytes.length; i += size) read(bytes.subarray(i, i + size));
      expect(got).toEqual(expected);
    }
  });

  it('refuses an absurd length', () => {
    expect(() => collect().read(Buffer.from([255, 255, 255, 255, 0]))).toThrow(/frame length/);
  });
});
