import { encode } from '@msgpack/msgpack';
import { EntryRecord } from '@holochain-open-dev/utils';
import type { Profile } from '@holochain-open-dev/profiles';
import { describe, expect, it } from 'vitest';
import { withoutRemoteAvatar } from './remote-avatar.js';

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
