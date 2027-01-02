import { consume } from '@lit/context';
import { localized, msg } from '@lit/localize';
import { StoreSubscriber } from '@holochain-open-dev/stores';
import { notifyError } from '@holochain-open-dev/elements';
import { css, html, LitElement } from 'lit';
import { customElement, query } from 'lit/decorators.js';

import '@shoelace-style/shoelace/dist/components/spinner/spinner.js';

import { mossStoreContext } from '../../context.js';
import type { MossStore } from '../../moss-store.js';
import { hubStyles, mossStyles } from '../../shared-styles.js';
import './lobby-address-note.js';

/** The way into the lobby: what others will see of me, and the name to go in with. */
@localized()
@customElement('lobby-join')
export class LobbyJoin extends LitElement {
  @consume({ context: mossStoreContext, subscribe: true })
  private _mossStore!: MossStore;

  private _lobby = new StoreSubscriber(
    this,
    () => this._mossStore.lobby.state,
    () => [this._mossStore],
  );

  @query('#nickname')
  private _nickname!: HTMLInputElement;

  private async join(e: Event) {
    e.preventDefault();
    try {
      await this._mossStore.lobby.goOnline(this._nickname.value);
    } catch (error) {
      console.error('[lobby]', error);
      notifyError(msg('That did not work. Try again in a moment.'));
    }
  }

  render() {
    const { status, settings } = this._lobby.value;
    const connecting = status === 'connecting';
    const name = settings.nickname || this._mossStore.persistedStore.personas.value()[0]?.nickname;
    return html`
      <section class="hub-card">
        <h2 class="hub-heading">${msg('See who is up for a game')}</h2>
        <p>
          ${msg(
            'The lobby is public. While you are in it, other players see your nickname, the games you would play and the store game you are in. They do not see your parties.',
          )}
          <lobby-address-note></lobby-address-note>
        </p>
        <form class="row items-center" @submit=${(e: Event) => this.join(e)}>
          <input
            id="nickname"
            required
            maxlength="40"
            pattern=".*\\S.*"
            aria-label=${msg('Nickname')}
            placeholder=${msg('Nickname')}
            .value=${name ?? ''}
            ?disabled=${connecting}
          />
          <button class="moss-button-play" type="submit" ?disabled=${connecting}>
            ${connecting ? html`<sl-spinner></sl-spinner>` : ''}${msg('Go online')}
          </button>
        </form>
        ${status === 'failed'
          ? html`<p class="problem" role="alert">${msg('The lobby could not be reached.')}</p>`
          : ''}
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
        max-width: 560px;
        margin: 40px auto;
        padding: 32px;
      }
      p {
        margin: 12px 0 20px;
        font-size: 14px;
        line-height: 1.5;
        color: var(--moss-color-text-muted);
      }
      form {
        gap: 12px;
      }
      input {
        box-sizing: border-box;
        flex: 1;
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
      .problem {
        margin: 12px 0 0;
        color: var(--moss-color-danger);
      }
    `,
  ];
}
