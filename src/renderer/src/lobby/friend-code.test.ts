import { describe, expect, it } from 'vitest';
import { friendCode, parseFriendCode } from './friend-code.js';

const agent = `uhCAk${'a'.repeat(47)}_`;

describe('friend codes', () => {
  it('can be read back, also from the middle of a message', () => {
    for (const nickname of ['Rowan', 'Rowan the/bold?', 'ローワン 🎲']) {
      const code = friendCode({ agent, nickname });
      expect(parseFriendCode(code)).toEqual({ agent, nickname });
      expect(parseFriendCode(`Add me: ${code}\nSee you`)).toEqual({ agent, nickname });
    }
  });

  it('are refused without a possible key and a name', () => {
    for (const text of [
      '',
      'https://example.org',
      'gamehub-friend:uhCAkshort/Rowan',
      `gamehub-friend:${agent}`,
      `gamehub-friend:${agent}/`,
      `gamehub-friend:${agent}/%`,
      `gamehub-friend:${agent}/%20`,
    ]) {
      expect(parseFriendCode(text)).toBeUndefined();
    }
  });
});
