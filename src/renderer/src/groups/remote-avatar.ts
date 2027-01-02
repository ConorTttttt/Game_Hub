import { mdiAccountGroup } from '@mdi/js';
import { wrapPathInSvg } from '@holochain-open-dev/elements';
import type { GroupProfile } from '@theweave/api';

type HasProfile = { readonly entry: { nickname: string; fields: Record<string, string> } };

/** Parties made for a match carry the picture of the game, which the store serves. */
const STORE = 'https://raw.githubusercontent.com/ConorTttttt/Game_Hub/';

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

const isFromStore = (icon: string) => URL.canParse(icon) && new URL(icon).href.startsWith(STORE);

/** The same for the icon of a party, which whoever manages the party chooses. */
export function withoutRemoteIcon<T extends GroupProfile | undefined>(profile: T): T {
  if (!profile || isEmbeddedImage(profile.icon_src) || isFromStore(profile.icon_src)) {
    return profile;
  }
  return { ...profile, icon_src: wrapPathInSvg(mdiAccountGroup) };
}
