import { msg, str } from '@lit/localize';
import { get } from '@holochain-open-dev/stores';
import { tell } from '../lobby/create-lobby-store.js';
import type { MossStore } from '../moss-store.js';
import { DEFAULT_PRODUCTION_TOOL_CURATION_CONFIGS } from '../tool-library/curation-configs.js';
import { toolLibraryFetch } from '../tool-library/library-fetch.js';
import { Moderators } from './moderators.js';
import { ReportMail } from './report-mail.js';

/**
 * The list is next to the games of Game Hub. Other lists that a player adds to the store
 * have no say in who gets reports.
 */
async function fetchModerators(): Promise<unknown> {
  const override = await window.electronAPI.getToolCurationOverride();
  const games = override || DEFAULT_PRODUCTION_TOOL_CURATION_CONFIGS[0].url;
  const response = await toolLibraryFetch.fetch(new URL('moderators.json', games).href, {
    cache: 'no-cache',
  });
  if (!response.ok) throw new Error(`The server answered ${response.status}.`);
  return response.json();
}

export const createModerators = ({ persistedStore }: MossStore) =>
  new Moderators({
    fetch: fetchModerators,
    load: () => persistedStore.moderators.value(),
    save: (moderators) => persistedStore.moderators.set(moderators),
  });

export const createReportMail = ({ safety, moderators, lobby }: MossStore) =>
  new ReportMail({
    safety,
    moderators: moderators.list,
    lobby: lobby.state,
    send: (content, to) => lobby.sendContent(content, to),
    onReport: ({ nickname, report }) => {
      const mask = get(safety.mask);
      void tell(
        msg('New player report'),
        msg(str`${mask(nickname)} reports ${mask(report.player.nickname)}`),
      );
    },
  });
