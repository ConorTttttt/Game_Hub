import { encode } from '@msgpack/msgpack';
import { EntryRecord } from '@holochain-open-dev/utils';
import type { Profile } from '@holochain-open-dev/profiles';
import { describe, expect, it } from 'vitest';
import { withoutRemoteAvatar, withoutRemoteIcon } from './remote-avatar.js';

describe('withoutRemoteAvatar', () => {
  const read = (avatar: string) => {
    const entry = encode({ nickname: 'A', fields: { avatar, motto: 'hi' } });
    const record = new EntryRecord<Profile>({ entry: { Present: { entry } } } as never);
    return withoutRemoteAvatar(record).entry;
  };

  it('keeps an avatar that is an image', () => {
    expect(read('data:image/png;base64,AA').fields.avatar).toBe('data:image/png;base64,AA');
  });

  it.each(['https://example.org/a.png', '//example.org/a.png', 'data:text/html,x'])(
    'does not load %s',
    (avatar) => expect(read(avatar)).toEqual({ nickname: 'A', fields: { motto: 'hi' } }),
  );
});

describe('withoutRemoteIcon', () => {
  const read = (icon_src: string) => withoutRemoteIcon({ name: 'P', icon_src })?.icon_src;
  const store = 'https://raw.githubusercontent.com/ConorTttttt/Game_Hub/';

  it.each(['data:image/png;base64,AA', `${store}main/games/salvo/cover.jpg`])('keeps %s', (icon) =>
    expect(read(icon)).toBe(icon),
  );

  it.each([
    'https://example.org/a.png',
    `${store}../evil/a.png`,
    'https://raw.githubusercontent.com@example.org/a.png',
    '/a.png',
  ])('does not load %s', (icon) => expect(read(icon)).toMatch(/^data:image\//));
});
