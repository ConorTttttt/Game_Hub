import { msg, str } from '@lit/localize';
import { GIANT_BY, type AchievementId } from './achievements.js';

/** Made anew each time, so that they follow the language. */
export const achievementTexts = (): Record<AchievementId, { title: string; how: string }> => ({
  'first-match': { title: msg('First match'), how: msg('Finish a match') },
  'first-win': { title: msg('First win'), how: msg('Win a match') },
  'three-in-a-row': { title: msg('On a roll'), how: msg('Win three matches in a row') },
  'two-games': { title: msg('Explorer'), how: msg('Finish matches in two different games') },
  'five-opponents': { title: msg('Good company'), how: msg('Play five different people') },
  rivals: { title: msg('Rivals'), how: msg('Play the same person ten times') },
  'giant-killer': {
    title: msg('Giant-killer'),
    how: msg(str`Beat somebody rated at least ${GIANT_BY} points higher`),
  },
  'ten-matches': { title: msg('Regular'), how: msg('Finish ten matches') },
  'hundred-matches': { title: msg('Veteran'), how: msg('Finish a hundred matches') },
});
