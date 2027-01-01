import { localized, msg, str } from '@lit/localize';
import { css, html, LitElement, nothing } from 'lit';
import { customElement, property } from 'lit/decorators.js';

import { getLocale } from '../../locales/localization.js';
import { anyModeTitle } from '../../open-matches/elements/mode-labels.js';
import { hubStyles, mossStyles } from '../../shared-styles.js';
import { EMPTY_RECORD, gunName, totals, winRate, type CareerRecord } from '../career-record.js';

const SHOWN_GUNS = 5;

export const percent = (share: number): string =>
  share.toLocaleString(getLocale(), { style: 'percent', maximumFractionDigits: 0 });

const number = (value: number, digits = 0): string =>
  value.toLocaleString(getLocale(), { maximumFractionDigits: digits });

/** The numbers of one player: overall, by mode and by gun. */
@localized()
@customElement('career-details')
export class CareerDetails extends LitElement {
  @property({ attribute: false })
  record: CareerRecord = EMPTY_RECORD;

  private renderTile(label: string, value: string) {
    return html`<div class="hub-card tile">
      <dt class="game-card-note">${label}</dt>
      <dd class="display-font">${value}</dd>
    </div>`;
  }

  private renderModes() {
    return html`
      <section class="hub-card box">
        <h3 class="hub-heading">${msg('By mode')}</h3>
        <table>
          <thead>
            <tr>
              <th scope="col">${msg('Mode')}</th>
              <th scope="col">${msg('Won')}</th>
              <th scope="col">${msg('Draw')}</th>
              <th scope="col">${msg('Lost')}</th>
              <th scope="col">${msg('Kills')}</th>
            </tr>
          </thead>
          <tbody>
            ${this.record.modes.map(
              ({ mode, won, drew, lost, finished, kills, best }) =>
                html`<tr>
                  <th scope="row">${anyModeTitle(mode)}</th>
                  ${finished > 0
                    ? html`<td colspan="3">
                        ${msg(str`${number(finished)} played, best wave ${number(best)}`)}
                      </td>`
                    : [won, drew, lost].map((n) => html`<td>${number(n)}</td>`)}
                  <td>${number(kills)}</td>
                </tr>`,
            )}
          </tbody>
        </table>
      </section>
    `;
  }

  private renderGuns() {
    const guns = this.record.guns.slice(0, SHOWN_GUNS);
    if (guns.length === 0) return nothing;
    return html`
      <section class="hub-card box">
        <h3 class="hub-heading">${msg('Favourite guns')}</h3>
        <ol class="guns">
          ${guns.map(
            ({ gun, kills }) =>
              html`<li>
                <span>${gunName(gun)}</span>
                <span class="kills">${msg(str`${number(kills)} kills`)}</span>
                <span class="track" aria-hidden="true"
                  ><span class="bar" style="width: ${(100 * kills) / guns[0].kills}%"></span
                ></span>
              </li>`,
          )}
        </ol>
      </section>
    `;
  }

  render() {
    const all = totals(this.record, 'all');
    const rate = winRate(all);
    return html`
      <dl class="tiles">
        ${this.renderTile(msg('Matches'), number(all.played))}
        ${this.renderTile(msg('Wins'), number(all.won))}
        ${this.renderTile(msg('Win rate'), rate === undefined ? '–' : percent(rate))}
        ${this.renderTile(msg('Kills'), number(all.kills))}
        ${this.renderTile(
          msg('Kills per match'),
          all.played > 0 ? number(all.kills / all.played, 1) : '–',
        )}
      </dl>
      ${all.played > 0
        ? html`<div class="columns">${this.renderModes()} ${this.renderGuns()}</div>`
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
      .tiles {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
        gap: 8px;
        margin: 0;
      }
      .tile {
        padding: 14px;
      }
      dd {
        margin: 4px 0 0;
        font-size: 28px;
        font-weight: 700;
      }
      .columns {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(300px, 1fr));
        gap: 8px;
        margin-top: 8px;
      }
      .box {
        padding: 16px;
      }
      .box .hub-heading {
        margin-bottom: 12px;
        font-size: 15px;
      }
      table {
        width: 100%;
        border-collapse: collapse;
        font-size: 14px;
        font-variant-numeric: tabular-nums;
      }
      th,
      td {
        padding: 6px 0 6px 8px;
        text-align: right;
        font-weight: 400;
      }
      th:first-child {
        padding-left: 0;
        text-align: left;
      }
      thead th {
        font-size: 12px;
        color: var(--moss-color-text-muted);
      }
      tbody tr {
        border-top: 1px solid var(--moss-color-border);
      }
      .guns {
        display: flex;
        flex-direction: column;
        gap: 12px;
        list-style: none;
        margin: 0;
        padding: 0;
        font-size: 14px;
      }
      .guns li {
        display: grid;
        grid-template-columns: 1fr auto;
        gap: 4px 12px;
      }
      .kills {
        color: var(--moss-color-text-muted);
        font-variant-numeric: tabular-nums;
      }
      .track {
        grid-column: 1 / -1;
        height: 8px;
      }
      .bar {
        display: block;
        min-width: 4px;
        height: 100%;
        border-radius: 0 4px 4px 0;
        background: var(--moss-color-accent);
      }
    `,
  ];
}
