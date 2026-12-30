import { msg } from '@lit/localize';
import type { Place, ReportReason } from '../safety-store.js';

export function reasonLabel(reason: ReportReason): string {
  switch (reason) {
    case 'harassment':
      return msg('Harassment or hate');
    case 'cheating':
      return msg('Cheating');
    case 'spam':
      return msg('Spam');
    case 'name':
      return msg('Offensive name');
    case 'other':
      return msg('Something else');
  }
}

export const placeLabel = (place: Place): string =>
  place === 'lobby' ? msg('In the lobby') : msg('In parties');
