import { consume } from '@lit/context';
import { localized, msg } from '@lit/localize';
import { StoreSubscriber } from '@holochain-open-dev/stores';
import { wrapPathInSvg } from '@holochain-open-dev/elements';
import { mdiPlay } from '@mdi/js';
import { css, html, LitElement } from 'lit';
import { customElement, property } from 'lit/decorators.js';

import '@shoelace-style/shoelace/dist/components/icon/icon.js';

import type { AppletStore } from '../applets/applet-store.js';
import { mossStoreContext } from '../context.js';
import type { MossStore } from '../moss-store.js';
import { hubStyles, mossStyles } from '../shared-styles.js';
import './game-art.js';

/** A game of the party. Dispatches `launch` when the person starts it. */
@localized()
@customElement('installed-game-card')
export class InstalledGameCard extends LitElement {
  @consume({ context: mossStoreContext, subscribe: true })
  private _mossStore!: MossStore;

  @property({ attribute: false })
  appletStore!: AppletStore;

  @property()
  name = '';

  private _logo = new StoreSubscriber(
    this,
    () => this._mossStore.appletLogo.get(this.appletStore.appletHash)!,
    () => [this.appletStore],
  );

  render() {
    const logo = this._logo.value;
    return html`
      <article class="hub-card game-card">
        <game-art .src=${logo.status === 'complete' ? logo.value : undefined}></game-art>
        <div class="game-card-body">
          <h3 class="game-card-title">${this.name}</h3>
          <button
            class="moss-button-play"
            style="width: 100%; margin-top: 12px;"
            @click=${() => this.dispatchEvent(new CustomEvent('launch'))}
          >
            <sl-icon .src=${wrapPathInSvg(mdiPlay)}></sl-icon>${msg('Launch')}
          </button>
        </div>
      </article>
    `;
  }

  static styles = [
    mossStyles,
    hubStyles,
    css`
      .game-card {
        min-height: 300px;
      }
    `,
  ];
}
