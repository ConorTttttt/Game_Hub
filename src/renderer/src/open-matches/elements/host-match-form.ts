import { consume } from '@lit/context';
import { localized, msg } from '@lit/localize';
import { StoreSubscriber } from '@holochain-open-dev/stores';
import { notifyError } from '@holochain-open-dev/elements';
import { css, html, LitElement } from 'lit';
import { customElement, state } from 'lit/decorators.js';

import { mossStoreContext } from '../../context.js';
import type { MossStore } from '../../moss-store.js';
import { hubStyles, mossStyles } from '../../shared-styles.js';
import { openMatchGames, type MatchMode } from '../modes.js';
import { modeTitle } from './mode-labels.js';

/** Opens a match of my own to everybody in the lobby. */
@localized()
@customElement('host-match-form')
export class HostMatchForm extends LitElement {
  @consume({ context: mossStoreContext, subscribe: true })
  private _mossStore!: MossStore;

  private _games = new StoreSubscriber(
    this,
    () => this._mossStore.storeGames,
    () => [this._mossStore],
  );

  @state()
  private _game: string | undefined;

  @state()
  private _mode: MatchMode = 'duel';

  @state()
  private _approve = false;

  @state()
  private _onlyInvited = false;

  @state()
  private _opening = false;

  private async open(game: string, mode: MatchMode) {
    this._opening = true;
    try {
      await this._mossStore.quickMatch.cancelSearch();
      await this._mossStore.openMatches.host(
        game,
        mode,
        this._approve && !this._onlyInvited,
        !this._onlyInvited,
      );
    } catch (e) {
      console.error('[open matches]', e);
      notifyError(msg('That did not work. Try again in a moment.'));
    } finally {
      this._opening = false;
    }
  }

  render() {
    const games = openMatchGames(this._games.value);
    const game = games.find((g) => g.id === this._game) ?? games[0];
    if (!game) {
      return html`<p class="hub-card game-card-note empty">
        ${msg('The store has no game with open matches at the moment.')}
      </p>`;
    }
    const mode = game.modes.includes(this._mode) ? this._mode : game.modes[0];
    return html`
      <section class="hub-card">
        <h2 class="hub-heading">${msg('Open a match')}</h2>
        ${games.length > 1
          ? html`<div class="choices" role="group" aria-label=${msg('Game')}>
              ${games.map((g) => this.renderChoice(g.title, g === game, () => (this._game = g.id)))}
            </div>`
          : html`<strong>${game.title}</strong>`}
        <div class="choices" role="group" aria-label=${msg('Kind of match')}>
          ${game.modes.map((m) =>
            this.renderChoice(modeTitle(m), m === mode, () => (this._mode = m)),
          )}
        </div>
        <label>
          <input
            type="checkbox"
            .checked=${this._onlyInvited}
            @change=${(e: Event) => (this._onlyInvited = (e.target as HTMLInputElement).checked)}
          />
          ${msg('Only friends and clan members whom I invite')}
        </label>
        <label>
          <input
            type="checkbox"
            ?disabled=${this._onlyInvited}
            .checked=${this._approve && !this._onlyInvited}
            @change=${(e: Event) => (this._approve = (e.target as HTMLInputElement).checked)}
          />
          ${msg('I decide who joins')}
        </label>
        <button
          class="moss-button-play"
          ?disabled=${this._opening}
          @click=${() => this.open(game.id, mode)}
        >
          ${msg('Open match')}
        </button>
      </section>
    `;
  }

  private renderChoice(label: string, selected: boolean, choose: () => void) {
    return html`<button
      class="hub-pill ${selected ? 'selected' : ''}"
      aria-pressed=${selected ? 'true' : 'false'}
      @click=${choose}
    >
      ${label}
    </button>`;
  }

  static styles = [
    mossStyles,
    hubStyles,
    css`
      :host {
        display: block;
      }
      section {
        display: flex;
        flex-direction: column;
        align-items: flex-start;
        gap: 16px;
        padding: 20px;
      }
      .choices {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
      }
      label {
        display: flex;
        align-items: center;
        gap: 8px;
        font-size: 14px;
        cursor: pointer;
      }
      input {
        width: 16px;
        height: 16px;
        margin: 0;
        accent-color: var(--moss-color-accent);
      }
      .empty {
        margin: 0;
        padding: 24px;
        text-align: center;
      }
    `,
  ];
}
