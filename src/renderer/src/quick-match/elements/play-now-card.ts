import { consume } from '@lit/context';
import { localized, msg, str } from '@lit/localize';
import { StoreSubscriber } from '@holochain-open-dev/stores';
import { notifyError, wrapPathInSvg } from '@holochain-open-dev/elements';
import { mdiPlay } from '@mdi/js';
import { css, html, LitElement, nothing } from 'lit';
import { customElement, query, state } from 'lit/decorators.js';

import '@shoelace-style/shoelace/dist/components/icon/icon.js';
import '@shoelace-style/shoelace/dist/components/spinner/spinner.js';

import { mossStoreContext } from '../../context.js';
import type { MossStore } from '../../moss-store.js';
import '../../lobby/elements/lobby-address-note.js';
import { hubStyles, mossStyles } from '../../shared-styles.js';
import type { ToolAndCurationInfo } from '../../types.js';
import { playNowGame } from '../create-quick-match.js';
import { nextGameNight } from '../game-nights.js';

/** The way into a game for somebody who knows nobody here. */
@localized()
@customElement('play-now-card')
export class PlayNowCard extends LitElement {
  @consume({ context: mossStoreContext, subscribe: true })
  private _mossStore!: MossStore;

  private _lobby = new StoreSubscriber(
    this,
    () => this._mossStore.lobby.state,
    () => [this._mossStore],
  );

  private _games = new StoreSubscriber(
    this,
    () => this._mossStore.storeGames,
    () => [this._mossStore],
  );

  private _quickMatch = new StoreSubscriber(
    this,
    () => this._mossStore.quickMatch.state,
    () => [this._mossStore],
  );

  private _gameNights = new StoreSubscriber(
    this,
    () => this._mossStore.gameNights.state,
    () => [this._mossStore],
  );

  @query('#play-now-name')
  private _name: HTMLInputElement | null | undefined;

  @state()
  private _starting = false;

  private async play(e: Event, game: ToolAndCurationInfo) {
    e.preventDefault();
    const { lobby, quickMatch } = this._mossStore;
    this._starting = true;
    try {
      if (this._lobby.value.status !== 'on') await lobby.goOnline(this._name?.value);
      await quickMatch.search(game.toolCompatibilityId);
    } catch (error) {
      console.error('[quick match]', error);
      notifyError(msg('The lobby could not be reached. Try again in a moment.'));
    } finally {
      this._starting = false;
    }
  }

  private async hearOfPlayers(game: ToolAndCurationInfo, on: boolean) {
    try {
      await this._mossStore.lobby.setInterest(game.toolCompatibilityId, on);
    } catch (e) {
      console.error('[quick match]', e);
      notifyError(msg('That did not work. Try again in a moment.'));
    }
  }

  private renderGameNight() {
    const { nights, reminder } = this._gameNights.value;
    const meeting = nextGameNight(nights, Date.now());
    if (!meeting) return nothing;
    const when = new Intl.DateTimeFormat(this._mossStore.persistedStore.locale.value(), {
      weekday: 'long',
      hour: '2-digit',
      minute: '2-digit',
    }).format(meeting.start);
    return html`
      <p class="night">
        <strong
          >${meeting.start <= Date.now()
            ? msg('Game night is on now')
            : msg(str`Next game night: ${when}`)}</strong
        >
        <label>
          <input
            type="checkbox"
            .checked=${reminder}
            @change=${(e: Event) =>
              this._mossStore.gameNights.setReminder((e.target as HTMLInputElement).checked)}
          />${msg('Remind me')}
        </label>
      </p>
    `;
  }

  private renderCompany(game: ToolAndCurationInfo) {
    const { status, online, settings } = this._lobby.value;
    if (status !== 'on') {
      return html`<p class="game-card-note">
        ${msg(
          'This takes you into the public lobby. Other players there see your nickname, the games you would play and the store game you are in.',
        )}
        <lobby-address-note></lobby-address-note>
      </p>`;
    }
    const id = game.toolCompatibilityId;
    const waiting = this._quickMatch.value.seekers.filter((s) => s.game === id).length;
    return html`
      <p class="game-card-note">
        <span class=${waiting > 0 ? 'busy' : ''}
          >${waiting > 0
            ? msg(str`Waiting for an opponent now: ${waiting}`)
            : msg(str`Other players online: ${online.length}`)}</span
        >
        <label>
          <input
            type="checkbox"
            .checked=${settings.games.includes(id)}
            @change=${(e: Event) =>
              this.hearOfPlayers(game, (e.target as HTMLInputElement).checked)}
          />${msg('Tell me when someone wants to play')}
        </label>
      </p>
    `;
  }

  render() {
    const game = playNowGame(this._games.value);
    // While a match is on, its bar at the top is the way back.
    if (!game || this._quickMatch.value.pairing) return nothing;
    const { status, settings } = this._lobby.value;
    const { title, icon } = game.toolInfoAndVersions;
    const name = settings.nickname || this._mossStore.persistedStore.personas.value()[0]?.nickname;
    return html`
      <section class="hub-card" aria-label=${msg('Play now')}>
        <img src=${icon} alt="" />
        <div class="text">
          <h2 class="hub-heading">${msg(str`Play ${title} now`)}</h2>
          <p>
            ${msg('Game Hub finds you an opponent. You need no party, invitation or friend code.')}
          </p>
          <form @submit=${(e: Event) => this.play(e, game)}>
            ${status === 'on'
              ? nothing
              : html`<input
                  id="play-now-name"
                  required
                  maxlength="40"
                  pattern=".*\\S.*"
                  aria-label=${msg('Nickname')}
                  placeholder=${msg('Nickname')}
                  .value=${name ?? ''}
                  ?disabled=${this._starting}
                />`}
            <button class="moss-button-play" type="submit" ?disabled=${this._starting}>
              ${this._starting
                ? html`<sl-spinner></sl-spinner>`
                : html`<sl-icon .src=${wrapPathInSvg(mdiPlay)}></sl-icon>`}${msg('Play now')}
            </button>
          </form>
          ${this.renderCompany(game)} ${this.renderGameNight()}
        </div>
      </section>
    `;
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
        align-items: center;
        gap: 24px;
        padding: 24px;
        margin-bottom: 24px;
        border-color: var(--moss-color-accent);
      }
      img {
        flex: 0 0 auto;
        width: 200px;
        height: 150px;
        border-radius: 12px;
        object-fit: cover;
      }
      .text {
        flex: 1;
        min-width: 0;
      }
      .hub-heading {
        font-size: 26px;
      }
      p {
        margin: 6px 0 0;
        font-size: 14px;
        line-height: 1.5;
      }
      p.game-card-note {
        font-size: 12px;
      }
      form {
        display: flex;
        flex-wrap: wrap;
        gap: 12px;
        margin: 14px 0;
      }
      input:not([type='checkbox']) {
        box-sizing: border-box;
        flex: 0 1 240px;
        min-width: 0;
        height: 42px;
        padding: 0 12px;
        border: 1px solid var(--moss-color-border);
        border-radius: 8px;
        font: inherit;
        font-size: 14px;
        color: var(--moss-color-text);
        background: var(--moss-color-app-bg);
      }
      button {
        min-width: 160px;
      }
      label {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        margin-left: 16px;
        cursor: pointer;
      }
      .busy {
        color: var(--moss-color-success);
      }
      @media (max-width: 900px) {
        img {
          display: none;
        }
      }
    `,
  ];
}
