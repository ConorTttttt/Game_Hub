import { describe, expect, it } from 'vitest';

import { parseLiveSignal, type LiveSignal } from './live-signal';
import { decodePicture, encodePicture } from './packet';

const stream = '0'.repeat(32);
const key = 'a'.repeat(64);

describe('parseLiveSignal', () => {
  it('reads each kind of signal', () => {
    const signals: LiveSignal[] = [
      { type: 'live', stream, game: 'Salvo', codec: 'vp8', full: false },
      { type: 'end', stream },
      { type: 'watch', stream, key },
      { type: 'admit', stream, key, address: 'ip:192.0.2.1:4000' },
      { type: 'refuse', stream },
    ];
    for (const s of signals) expect(parseLiveSignal(JSON.stringify(s))).toEqual(s);
  });

  it('refuses anything malformed', () => {
    const bad = [
      '{',
      'null',
      '{"type":"end"}',
      JSON.stringify({ type: 'end', stream: '../x' }),
      JSON.stringify({ type: 'watch', stream, key: 'short' }),
      JSON.stringify({ type: 'live', stream, game: 'x', codec: 'other', full: false }),
      JSON.stringify({ type: 'admit', stream, key, address: 'x'.repeat(3000) }),
      JSON.stringify({ type: 'other', stream }),
    ];
    for (const s of bad) expect(parseLiveSignal(s)).toBeUndefined();
  });
});

describe('a picture on the wire', () => {
  it('comes back as it was', () => {
    const picture = { key: true, timeMs: 123_456, data: new Uint8Array([1, 2, 3]) };
    expect(decodePicture(encodePicture(picture))).toEqual(picture);
    expect(decodePicture(new Uint8Array(3))).toBeUndefined();
  });
});
