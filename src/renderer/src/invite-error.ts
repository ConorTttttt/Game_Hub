import { msg, str } from '@lit/localize';
import { InviteParseError, isInviteLink } from '@theweave/utils';
import { WEAVE_PROTOCOL_VERSION, weaveVersionLabel } from '@theweave/moss-types';

const THIS_APP = weaveVersionLabel(WEAVE_PROTOCOL_VERSION);

/**
 * Explains a weave link made by a Moss version whose group DNA this version cannot
 * reach. Invites and asset links fail for the same reason but call for different
 * actions: an invite can be re-requested, an asset link points at content that only
 * exists in the other version.
 */
export function foreignVersionLinkMessage(link: string, foundVersion: string): string {
  if (isInviteLink(link)) {
    return inviteErrorMessage(
      new InviteParseError(
        'version-mismatch',
        `Link is for ${weaveVersionLabel(foundVersion)}.`,
        foundVersion,
      ),
    );
  }
  const foundApp = weaveVersionLabel(foundVersion);
  return msg(
    str`This link was created by ${foundApp} and points to content ${THIS_APP} cannot open. Open it in ${foundApp}.`,
  );
}

/**
 * Turns an invite parse failure into something a user can act on.
 *
 * The version mismatch case matters most: group DNAs differ between Moss versions, so
 * joining with an invite from another version would produce a group that looks joined
 * but never finds its peers. The message has to say that the invite is for a different
 * Moss version rather than that it is invalid.
 */
export function inviteErrorMessage(e: unknown): string {
  if (!(e instanceof InviteParseError)) {
    return msg(
      'Could not read that invite. Paste the full invite link or invite code you were given.',
    );
  }
  const foundApp = e.foundVersion && weaveVersionLabel(e.foundVersion);
  switch (e.reason) {
    case 'version-mismatch':
      return foundApp
        ? msg(
            str`This invite is for ${foundApp} and cannot be used to join a group from ${THIS_APP}. Ask for an invite created in ${THIS_APP}, or install ${foundApp} to join that group.`,
          )
        : msg(
            str`This invite was created by a different version of Game Hub and cannot be used to join a group from ${THIS_APP}.`,
          );
    case 'invalid-seed':
      return msg('This invite is incomplete. Ask the sender for the full invite link or code.');
    case 'invalid-progenitor':
      return msg('This invite is damaged. Ask the sender for a new invite link or code.');
    case 'wrong-format':
    default:
      return msg(
        'That does not look like a Game Hub invite. Paste the full invite link or invite code you were given.',
      );
  }
}
