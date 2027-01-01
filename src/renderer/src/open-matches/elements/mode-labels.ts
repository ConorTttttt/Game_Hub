import { msg } from '@lit/localize';
import { isMatchMode, type MatchMode } from '../modes.js';

export function modeTitle(mode: MatchMode): string {
  switch (mode) {
    case 'duel':
      return msg('1v1');
    case 'coop':
      return msg('Co-op');
    case 'gun_game':
      return msg('Gun game');
    case 'teams':
      return msg('2v2');
    case 'free_for_all':
      return msg('Free-for-all');
    case 'hold':
      return msg('Hold the point');
    case 'charge':
      return msg('Plant the charge');
    case 'case':
      return msg('Steal the case');
    case 'hunted':
      return msg('Hunted');
    case 'survival':
      return msg('Survival');
  }
}

/** A mode that this version does not know yet, such as `night_raid`, is shown by its id. */
export const anyModeTitle = (mode: string): string =>
  isMatchMode(mode) ? modeTitle(mode) : mode.replace(/[_-]+/g, ' ');
