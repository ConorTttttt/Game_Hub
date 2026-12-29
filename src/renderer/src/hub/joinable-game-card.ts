import { localized, msg } from '@lit/localize';
import { wrapPathInSvg } from '@holochain-open-dev/elements';
import type { EntryHash } from '@holochain/client';
import { mdiDownload } from '@mdi/js';
import { css, html, LitElement } from 'lit';
import { customElement, property } from 'lit/decorators.js';

import '@shoelace-style/shoelace/dist/components/icon/icon.js';

import type { GroupStore } from '../groups/group-store.js';
import { hubStyles, mossStyles } from '../shared-styles.js';
import '../groups/elements/applet-install-progress.js';
import './game-art.js';

/** A game that another member added to the party, and that I do not have yet. */
export type JoinableGame = {
  appletHash: EntryHash;
  name: string;
  subtitle: string | undefined;
  icon: string | undefined;
};

/** Dispatches `install` when the person wants the game too. */
@localized()
@customElement('joinable-game-card')
export class JoinableGameCard extends LitElement {
  @property({ attribute: false })
  game!: JoinableGame;

  @property({ attribute: false })
  groupStore!: GroupStore;

  @property({ type: Boolean })
  installing = false;

  @property({ type: Boolean })
  disabled = false;

  render() {
    return html`
      <article class="hub-card game-card">
        <game-art .src=${this.game.icon}></game-art>
        <div class="game-card-body">
          <h3 class="game-card-title">${this.game.name}</h3>
          <p class="game-card-note">${this.game.subtitle}</p>
          <button
            class="moss-button-play"
            style="width: 100%; margin-top: 12px;"
            ?disabled=${this.disabled || this.installing}
            @click=${() => this.dispatchEvent(new CustomEvent('install'))}
          >
            <sl-icon .src=${wrapPathInSvg(mdiDownload)}></sl-icon>${this.installing
              ? msg('Installing...')
              : msg('Install')}
          </button>
          ${this.installing
            ? html`<applet-install-progress
                style="margin-top: 10px;"
                .appletHash=${this.game.appletHash}
                .groupStore=${this.groupStore}
              ></applet-install-progress>`
            : ''}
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
      .game-card-note {
        margin: 4px 0 0;
      }
    `,
  ];
}
