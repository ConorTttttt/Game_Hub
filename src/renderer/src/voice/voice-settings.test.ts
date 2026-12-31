import { describe, expect, it } from 'vitest';
import { MAX_VOLUME, withVolume } from './voice-settings.js';

describe('withVolume', () => {
  it('keeps the volume of each member apart', () => {
    expect(withVolume({ ann: 0.5 }, 'ben', 1.5)).toEqual({ ann: 0.5, ben: 1.5 });
  });

  it('forgets a member whose volume is unchanged again', () => {
    expect(withVolume({ ann: 0.5, ben: 1.5 }, 'ann', 1)).toEqual({ ben: 1.5 });
  });

  it('stays within what can be played', () => {
    expect(withVolume({}, 'ann', 99)).toEqual({ ann: MAX_VOLUME });
    expect(withVolume({}, 'ann', -1)).toEqual({ ann: 0 });
  });
});
