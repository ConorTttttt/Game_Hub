import { localized, msg, str } from '@lit/localize';
import { css, html, LitElement, nothing } from 'lit';
import { customElement, property } from 'lit/decorators.js';

import { getLocale } from '../../locales/localization.js';
import { anyModeTitle } from '../../open-matches/elements/mode-labels.js';
import { hubStyles, mossStyles } from '../../shared-styles.js';
import type { CareerMatch } from '../career-record.js';

/** My latest matches, also those that do not count, with the reason why. */
@localized()
@customElement('career-matches')
export class CareerMatches extends LitElement {
  @property({ attribute: false })
  latest: CareerMatch[] = [];

  /** The names of the players whom I know, by their keys in the network of signed results. */
  @property({ attribute: false })
  names: Map<string, string> = new Map();

  private outcome({ outcome }: CareerMatch): string {
    if (!outcome) return '–';
    return {
      won: msg('Won'),
      drew: msg('Draw'),
      lost: msg('Lost'),
      finished: msg('Finished'),
    }[outcome];
  }

  /** In modes that are not won by kills alone. */
  private score({ mode, outcome, points }: CareerMatch): string | undefined {
    if (!points) return undefined;
    if (mode === 'survival') return msg(str`Wave ${points.mine}`);
    return outcome && points.best !== undefined ? `${points.mine} – ${points.best}` : undefined;
  }

  private note({ status }: CareerMatch): string | undefined {
    switch (status) {
      case 'confirmed':
        return undefined;
      case 'cut_short':
        return msg('Does not count: somebody left early');
      case 'disputed':
        return msg('Does not count: the players report different results');
      case 'unconfirmed':
        return msg('Counts once every player has confirmed it');
    }
  }

  private players({ others }: CareerMatch): string {
    const list = (withMe: boolean) =>
      others
        .filter((o) => o.withMe === withMe)
        .map(({ player, kills }) => {
          const name = this.names.get(player) ?? msg('Unknown player');
          return kills === undefined ? name : `${name} (${kills})`;
        })
        .join(', ');
    const [mates, opponents] = [list(true), list(false)];
    return [mates && msg(str`With ${mates}`), opponents && msg(str`Against ${opponents}`)]
      .filter((s) => s)
      .join(' · ');
  }

  render() {
    return html`<ul>
      ${this.latest.map((match) => {
        const note = this.note(match);
        const at = new Date(match.at).toLocaleString(getLocale(), {
          dateStyle: 'medium',
          timeStyle: 'short',
        });
        return html`<li class="hub-card">
          <span class="outcome ${match.outcome ?? ''}">${this.outcome(match)}</span>
          <div class="text">
            <strong
              >${[anyModeTitle(match.mode), this.score(match)].filter((s) => s).join(' · ')}</strong
            >
            <span>${this.players(match)}</span>
            <span class="game-card-note">${at}</span>
            ${note ? html`<span class="game-card-note">${note}</span>` : nothing}
          </div>
          ${match.myKills === undefined
            ? nothing
            : html`<span class="kills">${msg(str`${match.myKills} kills`)}</span>`}
        </li>`;
      })}
    </ul>`;
  }

  static styles = [
    mossStyles,
    hubStyles,
    css`
      :host {
        display: block;
      }
      ul {
        list-style: none;
        margin: 0;
        padding: 0;
      }
      li {
        display: flex;
        align-items: center;
        gap: 14px;
        padding: 10px 14px;
        margin-bottom: 8px;
        font-size: 14px;
      }
      .outcome {
        flex: 0 0 76px;
        font-weight: 600;
        color: var(--moss-color-text-muted);
      }
      .outcome.won {
        color: var(--moss-color-success);
      }
      .text {
        display: flex;
        flex-direction: column;
        flex: 1;
        min-width: 0;
        gap: 2px;
        overflow-wrap: anywhere;
      }
      .kills {
        flex: 0 0 auto;
        font-variant-numeric: tabular-nums;
      }
    `,
  ];
}
