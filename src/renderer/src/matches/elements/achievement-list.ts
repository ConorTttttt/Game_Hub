import { localized, msg, str } from '@lit/localize';
import { wrapPathInSvg } from '@holochain-open-dev/elements';
import { mdiLockOutline, mdiTrophyOutline } from '@mdi/js';
import { css, html, LitElement } from 'lit';
import { customElement, property } from 'lit/decorators.js';

import '@shoelace-style/shoelace/dist/components/icon/icon.js';

import { getLocale } from '../../locales/localization.js';
import { hubStyles, mossStyles } from '../../shared-styles.js';
import { achievementTexts } from '../achievement-texts.js';
import type { Achievement } from '../achievements.js';

/** All achievements: the unlocked ones first, then how far I am with the others. */
@localized()
@customElement('achievement-list')
export class AchievementList extends LitElement {
  @property({ attribute: false })
  achievements: Achievement[] = [];

  private state({ goal, progress, unlockedAt }: Achievement): string {
    if (unlockedAt === undefined) return goal > 1 ? msg(str`${progress} of ${goal}`) : '';
    const day = new Date(unlockedAt).toLocaleDateString(getLocale(), { dateStyle: 'medium' });
    return msg(str`Unlocked on ${day}`);
  }

  private renderAchievement(achievement: Achievement) {
    const { title, how } = achievementTexts()[achievement.id];
    const unlocked = achievement.unlockedAt !== undefined;
    return html`
      <li class="hub-card ${unlocked ? 'unlocked' : ''}">
        <sl-icon .src=${wrapPathInSvg(unlocked ? mdiTrophyOutline : mdiLockOutline)}></sl-icon>
        <div class="text">
          <strong>${title}</strong>
          <span>${how}</span>
          <span class="game-card-note">${this.state(achievement)}</span>
        </div>
      </li>
    `;
  }

  render() {
    const unlocked = this.achievements.filter((a) => a.unlockedAt !== undefined);
    const locked = this.achievements.filter((a) => a.unlockedAt === undefined);
    return html`<ul>
      ${[...unlocked, ...locked].map((a) => this.renderAchievement(a))}
    </ul>`;
  }

  static styles = [
    mossStyles,
    hubStyles,
    css`
      ul {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
        gap: 8px;
        list-style: none;
        margin: 0;
        padding: 0;
      }
      li {
        display: flex;
        gap: 12px;
        padding: 12px 14px;
        font-size: 13px;
      }
      sl-icon {
        flex: 0 0 auto;
        font-size: 22px;
        color: var(--moss-color-text-muted);
      }
      .unlocked sl-icon {
        color: var(--moss-color-accent);
      }
      li:not(.unlocked) .text {
        color: var(--moss-color-text-muted);
      }
      .text {
        display: flex;
        flex-direction: column;
        gap: 2px;
        min-width: 0;
      }
    `,
  ];
}
