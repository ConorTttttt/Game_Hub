export const TOOLS_LIBRARY_APP_ID = 'default-app#tool-library';

/**
 * The Weave protocol version this Game Hub version speaks. The number follows the
 * group DNA of the Moss version that Game Hub is built on. The `gamehub-` part keeps
 * its links and invites apart from those of a Moss install on the same computer.
 *
 * It is the single source of truth for the OS deep link scheme, the invite code
 * format and the weave URLs handed to applets. Bumping it makes this Moss version
 * claim its own deep link scheme, so that links produced by a Moss version with an
 * incompatible group DNA are rejected instead of silently opened.
 *
 * The scheme is also declared as a literal in `electron-builder.yml`; the two are
 * kept in sync by a unit test.
 */
export const WEAVE_PROTOCOL_VERSION = 'gamehub-0.16';

/** OS-registered URL scheme for deep links, e.g. `weave-gamehub-0.16`. */
export const WEAVE_URL_SCHEME = `weave-${WEAVE_PROTOCOL_VERSION}`;

/** Prefix of every weave deep link, e.g. `weave-gamehub-0.16://`. */
export const WEAVE_URL_PREFIX = `${WEAVE_URL_SCHEME}://`;

/**
 * Deep link schemes that earlier builds of this Moss version claimed and that now belong
 * to a different Moss version. Released on startup so those links reach the Moss version
 * whose group DNA can actually open them.
 *
 * Reset this whenever WEAVE_PROTOCOL_VERSION is bumped: it should list the schemes the
 * *previous* version of this file claimed, not accumulate every past scheme. A unit test
 * enforces that it never contains the current scheme.
 */
export const SUPERSEDED_URL_SCHEMES: readonly string[] = [];

/** Web page that forwards a weave URL passed in its query string to the desktop app. */
export const WEAVE_WEB_PREFIX = 'https://theweave.social/wal?';

/** Names the app and version that a protocol version belongs to, e.g. `Game Hub 0.16`. */
export function weaveVersionLabel(version: string): string {
  return version.startsWith('gamehub-')
    ? version.replace('gamehub-', 'Game Hub ')
    : `Moss ${version}`;
}
