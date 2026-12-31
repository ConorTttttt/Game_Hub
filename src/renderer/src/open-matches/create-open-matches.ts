import { get } from '@holochain-open-dev/stores';
import { msg, str } from '@lit/localize';
import type { ToolCompatibilityId } from '@theweave/moss-types';
import { OPEN_PARTY_EVENT, tell } from '../lobby/create-lobby-store.js';
import type { ReadyParty } from '../lobby/lobby-store.js';
import type { MossStore } from '../moss-store.js';
import { openMatchGames } from './modes.js';
import { OpenMatches } from './open-matches.js';

export function createOpenMatches(mossStore: MossStore): OpenMatches {
  const { lobby, quickMatch, clans } = mossStore;
  const mask = (text: string) => get(mossStore.safety.mask)(text);
  const title = (id: ToolCompatibilityId) =>
    get(mossStore.storeGames)[id]?.toolInfoAndVersions.title ?? '';
  const { hostParty, joinParty, leaveParty } = mossStore.matchParties;

  const openMatches = new OpenMatches({
    myKey: () => get(lobby.state).myKey,
    nickname: () => lobby.shownNickname(),
    blocked: () => get(lobby.state).settings.blocked,
    visible: () => get(lobby.state).settings.visibility !== 'hidden',
    audience: () => lobby.audience(),
    send: (content, to) => lobby.sendContent(content, to),
    version: (id, mode) => {
      const games = get(mossStore.storeGames);
      const offered = openMatchGames(games).find((game) => game.id === id);
      return offered?.modes.includes(mode) ? games[id].latestVersion.version : undefined;
    },
    hostParty,
    joinParty,
    openParty: (party) =>
      window.dispatchEvent(new CustomEvent<ReadyParty>(OPEN_PARTY_EVENT, { detail: party })),
    leaveParty,
    onGuest: ({ nickname, asks }, id) =>
      void tell(
        title(id),
        asks
          ? msg(str`${mask(nickname)} wants to join your match`)
          : msg(str`${mask(nickname)} joined your match`),
      ),
    knows: (agent) => lobby.isFriend(agent) || clans.mates().includes(agent),
    onInvite: ({ nickname, game }) =>
      void tell(title(game), msg(str`${mask(nickname)} invites you to a match`)),
    onStart: (id) => void tell(title(id), msg('Your match starts now')),
  });

  let wasOn = false;
  lobby.state.subscribe(({ status }) => {
    const on = status === 'on';
    if (wasOn && !on) openMatches.lobbyClosed();
    else if (on && !wasOn) void openMatches.lobbyOpened();
    else if (on) void openMatches.lobbyChanged();
    wasOn = on;
  });
  // Nobody can be in two matches, so Play now takes me out of an open one.
  quickMatch.state.subscribe(({ searching }) => {
    const { hosting, joining, playing } = get(openMatches.state);
    if (searching && (hosting || joining || playing)) void openMatches.leave();
  });
  return openMatches;
}
