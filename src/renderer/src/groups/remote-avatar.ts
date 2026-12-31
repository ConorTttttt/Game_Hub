type HasProfile = { readonly entry: { nickname: string; fields: Record<string, string> } };

/** Game Hub saves avatars as images, never as web addresses. */
const isEmbeddedImage = (avatar: string) => avatar.startsWith('data:image/');

/**
 * Leaves out an avatar that is a web address. Everyone in the party would load such an
 * image from a server that the member chose, which would learn their IP address.
 */
export function withoutRemoteAvatar<T extends HasProfile>(profile: T): T {
  const { entry } = profile;
  if (!entry.fields.avatar || isEmbeddedImage(entry.fields.avatar)) return profile;
  const { avatar: _, ...fields } = entry.fields;
  // The record decodes its entry anew on each read.
  return Object.defineProperty(profile, 'entry', { value: { ...entry, fields } });
}
