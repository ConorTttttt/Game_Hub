import { consume } from '@lit/context';
import { localized, msg, str } from '@lit/localize';
import { StoreSubscriber } from '@holochain-open-dev/stores';
import { css, html, LitElement } from 'lit';
import { customElement, state } from 'lit/decorators.js';

import { mossStoreContext } from '../../context.js';
import { getLocale } from '../../locales/localization.js';
import type { MossStore } from '../../moss-store.js';
import { hubStyles, mossStyles } from '../../shared-styles.js';
import type { MatchesState } from '../match-store.js';
import type { PlayedMatch } from '../played-match.js';
import { matchesPlayed, SETTLED_AFTER, type GameRating } from '../ratings.js';
import './achievement-list.js';

const PAGE_LENGTH = 20;

/** My matches in all games, with the ratings and achievements that follow from them. */
@localized()
@customElement('match-history')
export class MatchHistory extends LitElement {
  @consume({ context: mossStoreContext, subscribe: true })
  private _mossStore!: MossStore;

  private _matches = new StoreSubscriber(
    this,
    () => this._mossStore.matches.state,
    () => [this._mossStore],
  );

  @state()
  private _shown = PAGE_LENGTH;

  private outcome(match: PlayedMatch): string {
    if (match.opponents.length > 1 && match.outcome === 'lost') {
      return msg(str`Place ${match.myPlace}`);
    }
    return { won: msg('Won'), drew: msg('Draw'), lost: msg('Lost') }[match.outcome];
  }

  /** What a match did to my rating, or why it did nothing. */
  private effect({ id, status }: PlayedMatch, { ratings }: MatchesState): string {
    if (status === 'waiting') return msg('Waiting for the other side to confirm');
    if (status === 'disputed') return msg('The players report different results');
    const change = Math.round(ratings.changes.get(id)!.change);
    return change < 0 ? `−${-change}` : `+${change}`;
  }

  private renderMatch(match: PlayedMatch, matches: MatchesState) {
    const names = match.opponents.map((o) => o.name ?? msg('Unknown player')).join(', ');
    const at = new Date(match.at).toLocaleString(getLocale(), {
      dateStyle: 'medium',
      timeStyle: 'short',
    });
    return html`
      <li class="hub-card match">
        <span class="outcome ${match.status === 'confirmed' ? match.outcome : ''}"
          >${this.outcome(match)}</span
        >
        <div class="text">
          <strong>${match.title}</strong>
          <span>${msg(str`Against ${names}`)}</span>
          <span class="game-card-note">${at}</span>
        </div>
        <span class="effect game-card-note">${this.effect(match, matches)}</span>
      </li>
    `;
  }

  private renderRating(rating: GameRating) {
    const { title, won, drew, lost } = rating;
    const left = SETTLED_AFTER - matchesPlayed(rating);
    return html`
      <li class="hub-card rating">
        <strong>${title}</strong>
        <span class="number display-font">${Math.round(rating.rating)}</span>
        <span class="game-card-note">${msg(str`${won} won, ${lost} lost, ${drew} drawn`)}</span>
        ${left > 0
          ? html`<span class="game-card-note"
              >${msg(str`Still settling: ${left} more to play`)}</span
            >`
          : ''}
      </li>
    `;
  }

  render() {
    const state = this._matches.value;
    const { matches, ratings, achievements } = state;
    return html`
      ${ratings.byGame.size > 0
        ? html`<h2 class="hub-heading">${msg('Ratings')}</h2>
            <ul class="ratings">
              ${[...ratings.byGame.values()].map((rating) => this.renderRating(rating))}
            </ul>`
        : ''}
      <h2 class="hub-heading">${msg('Achievements')}</h2>
      <achievement-list .achievements=${achievements}></achievement-list>
      <h2 class="hub-heading">${msg('Match history')}</h2>
      ${matches.length > 0
        ? html`<ul class="matches">
            ${matches.slice(0, this._shown).map((match) => this.renderMatch(match, state))}
          </ul>`
        : html`<div class="hub-card empty">
            ${msg('No matches yet. Games that report their results add them here.')}
          </div>`}
      ${matches.length > this._shown
        ? html`<button class="hub-outline-button" @click=${() => (this._shown += PAGE_LENGTH)}>
            ${msg('Show more')}
          </button>`
        : ''}
      <p class="game-card-note">
        ${msg(
          'Your matches are kept on this computer. Only the players of a match are told its result and the rating you had before it. A match counts once all of them confirm it.',
        )}
      </p>
    `;
  }

  static styles = [
    mossStyles,
    hubStyles,
    css`
      :host {
        display: block;
        max-width: 760px;
        margin: 0 auto;
        padding: 24px;
        color: var(--moss-color-text);
      }
      .hub-heading {
        margin: 28px 0 12px;
      }
      .hub-heading:first-child {
        margin-top: 0;
      }
      ul {
        list-style: none;
        margin: 0;
        padding: 0;
      }
      .ratings {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
        gap: 8px;
      }
      .rating {
        display: flex;
        flex-direction: column;
        gap: 2px;
        padding: 14px;
        font-size: 14px;
      }
      .number {
        font-size: 30px;
        font-weight: 700;
      }
      .match {
        display: flex;
        align-items: center;
        gap: 14px;
        padding: 10px 14px;
        margin-bottom: 8px;
      }
      .outcome {
        flex: 0 0 76px;
        font-size: 14px;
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
        font-size: 14px;
        overflow-wrap: anywhere;
      }
      .effect {
        flex: 0 1 auto;
        max-width: 180px;
        text-align: right;
      }
      .empty {
        padding: 28px 24px;
        text-align: center;
        font-size: 14px;
        color: var(--moss-color-text-muted);
      }
      p {
        margin: 20px 0 0;
        line-height: 1.5;
      }
    `,
  ];
}
