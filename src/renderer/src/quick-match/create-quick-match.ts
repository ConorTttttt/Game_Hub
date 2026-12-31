import { get } from '@holochain-open-dev/stores';
import { msg, str } from '@lit/localize';
import type { ToolCompatibilityId } from '@theweave/moss-types';
import { OPEN_PARTY_EVENT, tell } from '../lobby/create-lobby-store.js';
import type { ReadyParty } from '../lobby/lobby-store.js';
import type { MossStore } from '../moss-store.js';
import type { ToolAndCurationInfo } from '../types.js';
import { QuickMatch } from './quick-match.js';

/** The game that Play now offers. One game means one queue, so that few players still meet. */
const PLAY_NOW_TOOL = 'salvo';

export function playNowGame(
  games: Record<ToolCompatibilityId, ToolAndCurationInfo>,
): ToolAndCurationInfo | undefined {
  return Object.values(games).find((g) => g.toolInfoAndVersions.id === PLAY_NOW_TOOL);
}

export function createQuickMatch(mossStore: MossStore): QuickMatch {
  const { lobby } = mossStore;
  const mask = (text: string) => get(mossStore.safety.mask)(text);
  const title = (id: ToolCompatibilityId) =>
    get(mossStore.storeGames)[id]?.toolInfoAndVersions.title ?? '';
  const { hostParty, joinParty, leaveParty, removeLeftOver } = mossStore.matchParties;
  removeLeftOver();

  const quickMatch = new QuickMatch({
    myKey: () => get(lobby.state).myKey,
    nickname: () => get(lobby.state).settings.nickname,
    blocked: () => get(lobby.state).settings.blocked,
    audience: () => lobby.audience(),
    send: (content, to) => lobby.sendContent(content, to),
    hostParty,
    joinParty,
    openParty: (party) =>
      window.dispatchEvent(new CustomEvent<ReadyParty>(OPEN_PARTY_EVENT, { detail: party })),
    leaveParty,
    onOpponent: ({ nickname }, id) =>
      void tell(title(id), msg(str`${mask(nickname)} is up for a match. It starts in a moment.`)),
    interested: (id) => get(lobby.state).settings.games.includes(id),
    onSeeker: ({ nickname, game: id }) =>
      void tell(title(id), msg(str`${mask(nickname)} is looking for an opponent`)),
  });

  let wasOn = false;
  lobby.state.subscribe(({ status }) => {
    const on = status === 'on';
    if (wasOn && !on) quickMatch.lobbyClosed();
    else if (on) void quickMatch.lobbyChanged();
    wasOn = on;
  });
  return quickMatch;
}
