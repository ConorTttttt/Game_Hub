import { consume } from '@lit/context';
import { localized, msg } from '@lit/localize';
import { StoreSubscriber } from '@holochain-open-dev/stores';
import { notifyError } from '@holochain-open-dev/elements';
import { css, html, LitElement } from 'lit';
import { customElement, state } from 'lit/decorators.js';

import { mossStoreContext } from '../../context.js';
import type { MossStore } from '../../moss-store.js';
import { hubStyles, mossStyles } from '../../shared-styles.js';
import { MAX_STATUS_TEXT } from '../messages.js';

/** The words that others see next to my name. */
@localized()
@customElement('my-status')
export class MyStatus extends LitElement {
  @consume({ context: mossStoreContext, subscribe: true })
  private _mossStore!: MossStore;

  private _lobby = new StoreSubscriber(
    this,
    () => this._mossStore.lobby.state,
    () => [this._mossStore],
  );

  /** What I typed and did not save yet. */
  @state()
  private _draft: string | undefined;

  private async save(e: Event) {
    e.preventDefault();
    if (this._draft === undefined) return;
    const text = this._draft;
    this._draft = undefined;
    try {
      await this._mossStore.lobby.setStatusText(text);
    } catch (error) {
      console.error('[lobby]', error);
      notifyError(msg('That did not work. Try again in a moment.'));
    }
  }

  render() {
    const saved = this._lobby.value.settings.statusText;
    const text = this._draft ?? saved;
    return html`
      <form @submit=${(e: Event) => this.save(e)}>
        <label for="status">${msg('Your status')}</label>
        <div class="row items-center">
          <input
            id="status"
            maxlength=${MAX_STATUS_TEXT}
            placeholder=${msg('For example: back at 8')}
            .value=${text}
            @input=${(e: Event) => (this._draft = (e.target as HTMLInputElement).value)}
          />
          ${text === saved
            ? ''
            : html`<button class="hub-outline-button" type="submit">${msg('Save')}</button>`}
        </div>
        <span class="game-card-note"
          >${msg('Everybody in the lobby can read it. Leave it empty for none.')}</span
        >
      </form>
    `;
  }

  static styles = [
    mossStyles,
    hubStyles,
    css`
      :host {
        display: block;
      }
      form {
        display: flex;
        flex-direction: column;
        gap: 6px;
      }
      label {
        font-size: 13px;
        font-weight: 500;
      }
      .row {
        gap: 8px;
      }
      input {
        box-sizing: border-box;
        flex: 1;
        min-width: 0;
        height: 34px;
        padding: 0 10px;
        border: 1px solid var(--moss-color-border);
        border-radius: 8px;
        font: inherit;
        font-size: 13px;
        color: var(--moss-color-text);
        background: var(--moss-color-app-bg);
      }
    `,
  ];
}
