import { localized, msg, str } from '@lit/localize';
import { css, html, LitElement, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';

import { MATCH_MODES } from '../../open-matches/modes.js';
import { anyModeTitle } from '../../open-matches/elements/mode-labels.js';
import { hubStyles, mossStyles } from '../../shared-styles.js';
import { winRate, type ModeFilter } from '../career-record.js';
import { leaderboard, RATE_FROM, type Contender, type RankBy, type Row } from '../leaderboard.js';
import { percent } from './career-details.js';

/** Nobody wins these, so they are ranked by the best result. */
const BY_BEST: readonly ModeFilter[] = ['survival'];

/** Ranks some players. A click on one of them fires `career-selected` with their lobby key. */
@localized()
@customElement('career-leaderboard')
export class CareerLeaderboard extends LitElement {
  @property({ attribute: false })
  contenders: Contender[] = [];

  /** Players who belong here but have not told me their key yet. */
  @property({ attribute: false })
  waitingFor: string[] = [];

  /** Players who chose not to show their career. */
  @property({ attribute: false })
  notShown: string[] = [];

  @state()
  private _filter: ModeFilter = 'versus';

  @state()
  private _by: RankBy = 'won';

  /** The modes of this version, and others that somebody here has played. */
  private get modes(): string[] {
    const played = this.contenders.flatMap(({ record }) => record.modes.map((m) => m.mode));
    return [...new Set([...Object.keys(MATCH_MODES), ...played])];
  }

  private choose(filter: ModeFilter) {
    this._filter = filter;
    const byBest = BY_BEST.includes(filter);
    if (byBest !== (this._by === 'best')) this._by = byBest ? 'best' : 'won';
  }

  private select(agent: string) {
    this.dispatchEvent(new CustomEvent('career-selected', { detail: agent }));
  }

  private renderRow({ rank, me, agent, nickname, totals }: Row) {
    const rate = winRate(totals);
    const values: [RankBy | undefined, string | number][] = [
      [undefined, totals.played],
      BY_BEST.includes(this._filter) ? ['best', totals.best] : ['won', totals.won],
      ['kills', totals.kills],
    ];
    if (!BY_BEST.includes(this._filter))
      values.push(['rate', rate === undefined ? '–' : percent(rate)]);
    return html`
      <tr class=${me ? 'me' : ''}>
        <td class="rank display-font">${rank ?? '–'}</td>
        <th scope="row">
          <button aria-label=${msg(str`Career of ${nickname}`)} @click=${() => this.select(agent)}>
            ${nickname}</button
          >${me ? html`<span class="game-card-note">${msg('You')}</span>` : nothing}
        </th>
        ${values.map(([by, value]) => html`<td class=${by === this._by ? 'by' : ''}>${value}</td>`)}
      </tr>
    `;
  }

  private renderSort(by: RankBy, label: string) {
    const selected = this._by === by;
    return html`<th scope="col" aria-sort=${selected ? 'descending' : 'none'}>
      <button class=${selected ? 'by' : ''} @click=${() => (this._by = by)}>
        ${label}${selected ? ' ↓' : ''}
      </button>
    </th>`;
  }

  render() {
    const rows = leaderboard(this.contenders, this._filter, this._by);
    const list = (names: string[]) => names.join(', ');
    return html`
      <select
        aria-label=${msg('Mode')}
        @change=${(e: Event) => this.choose((e.target as HTMLSelectElement).value)}
      >
        <option value="versus" ?selected=${this._filter === 'versus'}>
          ${msg('All modes against other players')}
        </option>
        ${this.modes.map(
          (mode) =>
            html`<option value=${mode} ?selected=${this._filter === mode}>
              ${anyModeTitle(mode)}
            </option>`,
        )}
      </select>
      <div class="hub-card">
        <table>
          <thead>
            <tr>
              <th scope="col"><span class="only-read">${msg('Rank')}</span></th>
              <th scope="col">${msg('Player')}</th>
              <th scope="col">${msg('Matches')}</th>
              ${BY_BEST.includes(this._filter)
                ? html`${this.renderSort('best', msg('Best wave'))}
                  ${this.renderSort('kills', msg('Kills'))}`
                : html`${this.renderSort('won', msg('Wins'))}
                  ${this.renderSort('kills', msg('Kills'))}
                  ${this.renderSort('rate', msg('Win rate'))}`}
            </tr>
          </thead>
          <tbody>
            ${rows.map((row) => this.renderRow(row))}
          </tbody>
        </table>
      </div>
      ${this._by === 'rate'
        ? html`<p class="game-card-note">
            ${msg(str`The win rate counts from ${RATE_FROM} matches on.`)}
          </p>`
        : nothing}
      ${this.waitingFor.length > 0
        ? html`<p class="game-card-note">
            ${msg(
              str`Not here yet: ${list(this.waitingFor)}. They appear once they have started their career and you are both online at the same time.`,
            )}
          </p>`
        : nothing}
      ${this.notShown.length > 0
        ? html`<p class="game-card-note">
            ${msg(str`Do not show their career: ${list(this.notShown)}`)}
          </p>`
        : nothing}
    `;
  }

  static styles = [
    mossStyles,
    hubStyles,
    css`
      :host {
        display: block;
      }
      select {
        box-sizing: border-box;
        height: 34px;
        padding: 0 12px;
        margin-bottom: 12px;
        border: 1px solid var(--moss-color-border);
        border-radius: 8px;
        font: inherit;
        font-size: 12px;
        color: var(--moss-color-text);
        background: var(--moss-color-surface);
      }
      .hub-card {
        overflow-x: auto;
        padding: 4px 0;
      }
      table {
        width: 100%;
        border-collapse: collapse;
        font-size: 14px;
        font-variant-numeric: tabular-nums;
      }
      th,
      td {
        padding: 10px 14px;
        text-align: right;
        font-weight: 400;
        white-space: nowrap;
      }
      thead th {
        font-size: 12px;
        color: var(--moss-color-text-muted);
      }
      .rank {
        width: 24px;
        font-weight: 700;
        text-align: left;
      }
      thead th:nth-child(2),
      tbody th {
        text-align: left;
      }
      tbody th {
        width: 60%;
        overflow-wrap: anywhere;
        white-space: normal;
      }
      tbody tr {
        border-top: 1px solid var(--moss-color-border);
      }
      .me {
        background: var(--moss-color-accent-subtle);
      }
      button {
        all: unset;
        cursor: pointer;
      }
      button:hover {
        text-decoration: underline;
      }
      button:focus-visible,
      select:focus-visible {
        outline: 2px solid var(--moss-color-accent);
      }
      tbody button {
        margin-right: 8px;
        font-weight: 600;
      }
      .by {
        font-weight: 700;
        color: var(--moss-color-text);
      }
      .only-read {
        position: absolute;
        width: 1px;
        height: 1px;
        overflow: hidden;
        clip-path: inset(50%);
      }
      p {
        margin: 10px 4px 0;
        line-height: 1.5;
      }
    `,
  ];
}
