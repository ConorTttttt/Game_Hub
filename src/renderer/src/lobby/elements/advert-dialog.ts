import { consume } from '@lit/context';
import { localized, msg } from '@lit/localize';
import { StoreSubscriber } from '@holochain-open-dev/stores';
import { notifyError } from '@holochain-open-dev/elements';
import type { ToolCompatibilityId } from '@theweave/moss-types';
import { css, html, LitElement } from 'lit';
import { customElement, query, state } from 'lit/decorators.js';

import { mossStoreContext } from '../../context.js';
import type { MossStore } from '../../moss-store.js';
import { hubStyles, mossStyles } from '../../shared-styles.js';
import '../../ui/moss-dialog.js';
import type { MossDialog } from '../../ui/moss-dialog.js';

const MAX_NOTE = 200;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/** The value that a datetime-local input has at a time, in the time zone of this computer. */
function localInputValue(time: number): string {
  const offset = new Date(time).getTimezoneOffset() * 60_000;
  return new Date(time - offset).toISOString().slice(0, 16);
}

/** Posts "I want to play this and need so many others" to the lobby. */
@localized()
@customElement('advert-dialog')
export class AdvertDialog extends LitElement {
  @consume({ context: mossStoreContext, subscribe: true })
  private _mossStore!: MossStore;

  private _games = new StoreSubscriber(
    this,
    () => this._mossStore.storeGames,
    () => [this._mossStore],
  );

  @query('moss-dialog')
  private _dialog!: MossDialog;

  @query('form')
  private _form!: HTMLFormElement;

  @state()
  private _later = false;

  @state()
  private _posting = false;

  show(game?: ToolCompatibilityId) {
    this._form.reset();
    this._later = false;
    if (game) (this._form.elements.namedItem('game') as HTMLSelectElement).value = game;
    this._dialog.show();
  }

  private async post(e: Event) {
    e.preventDefault();
    const data = new FormData(this._form);
    const time = data.get('time');
    this._posting = true;
    try {
      await this._mossStore.lobby.advertise({
        game: String(data.get('game')),
        note: String(data.get('note')).trim(),
        players: Number(data.get('players')),
        startsAt: this._later && time ? new Date(String(time)).getTime() : undefined,
      });
      this._dialog.hide();
    } catch (error) {
      console.error('[lobby]', error);
      notifyError(msg('The advert could not be posted.'));
    } finally {
      this._posting = false;
    }
  }

  render() {
    const now = Date.now();
    return html`
      <moss-dialog width="480px" contentPadding="32px 40px">
        <span slot="header">${msg('Post an advert')}</span>
        <form slot="content" @submit=${(e: Event) => this.post(e)}>
          <label>
            ${msg('Game')}
            <select name="game" required>
              ${Object.entries(this._games.value).map(
                ([id, game]) =>
                  html`<option value=${id}>${game.toolInfoAndVersions.title}</option>`,
              )}
            </select>
          </label>
          <label>
            ${msg('How many other players?')}
            <input name="players" type="number" min="1" max="63" value="1" required />
          </label>
          <label>
            ${msg('When?')}
            <select
              name="when"
              @change=${(e: Event) =>
                (this._later = (e.target as HTMLSelectElement).value === 'later')}
            >
              <option value="now">${msg('Now')}</option>
              <option value="later">${msg('Later')}</option>
            </select>
          </label>
          ${this._later
            ? html`<label>
                ${msg('Start')}
                <input
                  name="time"
                  type="datetime-local"
                  required
                  min=${localInputValue(now)}
                  max=${localInputValue(now + WEEK_MS)}
                />
              </label>`
            : ''}
          <label>
            ${msg('Message (optional)')}
            <textarea
              name="note"
              rows="2"
              maxlength=${MAX_NOTE}
              placeholder=${msg('For example: beginners welcome')}
            ></textarea>
          </label>
          <p class="game-card-note">
            ${msg('Everybody in the lobby can read this. It closes an hour after the start.')}
          </p>
          <button class="moss-button-play" type="submit" ?disabled=${this._posting}>
            ${msg('Post')}
          </button>
        </form>
      </moss-dialog>
    `;
  }

  static styles = [
    mossStyles,
    hubStyles,
    css`
      form {
        display: flex;
        flex-direction: column;
        gap: 16px;
        width: 380px;
      }
      label {
        display: flex;
        flex-direction: column;
        gap: 6px;
        font-size: 13px;
        font-weight: 500;
      }
      input,
      select,
      textarea {
        box-sizing: border-box;
        width: 100%;
        padding: 10px 12px;
        border: 1px solid var(--moss-color-border);
        border-radius: 8px;
        font: inherit;
        font-size: 14px;
        resize: vertical;
        color: var(--moss-color-text);
        background: var(--moss-color-app-bg);
      }
      p {
        margin: 0;
      }
    `,
  ];
}
