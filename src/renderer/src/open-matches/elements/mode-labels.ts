import { msg } from '@lit/localize';
import type { MatchMode } from '../modes.js';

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
  }
}
