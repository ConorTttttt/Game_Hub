import { consume } from '@lit/context';
import { localized, msg, str } from '@lit/localize';
import { StoreSubscriber } from '@holochain-open-dev/stores';
import { notifyError } from '@holochain-open-dev/elements';
import { css, html, LitElement, nothing } from 'lit';
import { customElement } from 'lit/decorators.js';

import '@shoelace-style/shoelace/dist/components/spinner/spinner.js';

import { mossStoreContext } from '../../context.js';
import type { MossStore } from '../../moss-store.js';
import { hubStyles, mossStyles } from '../../shared-styles.js';
import type { JoinRequest } from '../lobby-store.js';

/** Requests to join my adverts. Lies over every page, because I may be in another game. */
@localized()
@customElement('lobby-requests')
export class LobbyRequests extends LitElement {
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

  private gameTitle(hash: string): string {
    const advert = this._lobby.value.adverts.find((a) => a.hash === hash);
    return (advert && this._games.value[advert.game]?.toolInfoAndVersions.title) ?? '';
  }

  private async run(action: () => Promise<void>) {
    try {
      await action();
    } catch (e) {
      console.error('[lobby]', e);
      notifyError(msg('The party could not be set up.'));
    }
  }

  private renderRequest(request: JoinRequest) {
    const { lobby } = this._mossStore;
    return html`
      <div class="hub-card request" role="alert">
        <span class="text">
          <strong>${request.nickname}</strong>
          ${msg(str`wants to play ${this.gameTitle(request.advert)}`)}
        </span>
        <button class="hub-outline-button" @click=${() => this.run(() => lobby.decline(request))}>
          ${msg('Decline')}
        </button>
        <button class="moss-button-play" @click=${() => this.run(() => lobby.accept(request))}>
          ${msg('Accept')}
        </button>
      </div>
    `;
  }

  render() {
    const { requests, settingUp, asked } = this._lobby.value;
    const joining = Object.keys(asked).find((hash) => asked[hash] === 'joining');
    const progress = settingUp
      ? msg(str`Setting up a party for ${this.gameTitle(settingUp)}`)
      : joining
        ? msg(str`Joining a party for ${this.gameTitle(joining)}`)
        : undefined;
    return html`
      ${progress
        ? html`<div class="hub-card request" role="status">
            <sl-spinner></sl-spinner>
            <span class="text"
              >${progress}
              <span class="game-card-note"
                >${msg('The first party on a computer takes a few minutes to prepare.')}</span
              ></span
            >
          </div>`
        : nothing}
      ${requests.map((request) => this.renderRequest(request))}
    `;
  }

  static styles = [
    mossStyles,
    hubStyles,
    css`
      :host {
        position: fixed;
        right: 24px;
        bottom: 24px;
        z-index: 10;
        display: flex;
        flex-direction: column;
        gap: 8px;
        width: 380px;
      }
      .request {
        display: flex;
        align-items: center;
        gap: 10px;
        padding: 14px;
        border-color: var(--moss-color-accent);
        box-shadow: 0 8px 24px var(--moss-color-shadow);
      }
      .text {
        flex: 1;
        min-width: 0;
        font-size: 14px;
        overflow-wrap: anywhere;
      }
      .game-card-note {
        display: block;
      }
    `,
  ];
}
