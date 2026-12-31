import { msg, str } from '@lit/localize';
import { get } from '@holochain-open-dev/stores';
import { tell } from '../lobby/create-lobby-store.js';
import type { MossStore } from '../moss-store.js';
import { fetchGamesFile } from '../tool-library/games-file.js';
import { Moderators } from './moderators.js';
import { ReportMail } from './report-mail.js';

export const createModerators = ({ persistedStore }: MossStore) =>
  new Moderators({
    fetch: () => fetchGamesFile('moderators.json'),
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
