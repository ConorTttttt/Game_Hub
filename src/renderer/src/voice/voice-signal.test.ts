import { describe, expect, it } from 'vitest';
import { parseVoiceSignal } from './voice-signal.js';

const offer = { type: 'offer', session: 's1', to: 's2', call: 'c1', sdp: 'v=0' };
const parse = (value: unknown) => parseVoiceSignal(JSON.stringify(value));

describe('parseVoiceSignal', () => {
  it('reads every kind of signal and drops unknown fields', () => {
    expect(parse({ type: 'here', session: 's1', extra: 1 })).toEqual({
      type: 'here',
      session: 's1',
    });
    expect(parse({ type: 'bye', session: 's1' })).toEqual({ type: 'bye', session: 's1' });
    expect(parse(offer)).toEqual(offer);
    expect(parse({ ...offer, type: 'answer' })).toEqual({ ...offer, type: 'answer' });
  });

  it('rejects what is malformed', () => {
    expect(parseVoiceSignal('{')).toBeUndefined();
    for (const value of [
      null,
      7,
      { type: 'here' },
      { type: 'here', session: '' },
      { type: 'here', session: 'x'.repeat(65) },
      { type: 'other', session: 's1' },
      { ...offer, to: undefined },
      { ...offer, call: 4 },
      { ...offer, sdp: undefined },
      { ...offer, sdp: 'x'.repeat(20_001) },
    ]) {
      expect(parse(value)).toBeUndefined();
    }
  });
});
