import { msg } from '@lit/localize';
import { tell } from '../lobby/create-lobby-store.js';
import type { MossStore } from '../moss-store.js';
import { fetchGamesFile } from '../tool-library/games-file.js';
import { GameNights } from './game-nights.js';

export const createGameNights = ({ persistedStore }: MossStore) =>
  new GameNights({
    fetch: () => fetchGamesFile('game-nights.json'),
    wantsReminder: () => persistedStore.gameNightReminder.value(),
    setReminder: (on) => persistedStore.gameNightReminder.set(on),
    onStart: () =>
      void tell(msg('Game night'), msg('It has started. Press Play now to find an opponent.')),
  });
