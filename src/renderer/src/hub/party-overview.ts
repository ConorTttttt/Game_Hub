import { consume } from '@lit/context';
import { localized, msg } from '@lit/localize';
import {
  pipe,
  sliceAndJoin,
  StoreSubscriber,
  type AsyncReadable,
} from '@holochain-open-dev/stores';
import type { GetonlyMap } from '@holochain-open-dev/utils';
import { encodeHashToBase64, type EntryHash } from '@holochain/client';
import type { GroupProfile } from '@theweave/api';
import { wrapPathInSvg } from '@holochain-open-dev/elements';
import { mdiPlay, mdiPlus } from '@mdi/js';
import { css, html, LitElement } from 'lit';
import { customElement, property } from 'lit/decorators.js';

import '@shoelace-style/shoelace/dist/components/icon/icon.js';

import type { AppletStore } from '../applets/applet-store.js';
import { toolNameFromStatus } from '../applets/tool-name.js';
import { mossStoreContext } from '../context.js';
import { groupStoreContext } from '../groups/context.js';
import type { GroupStore } from '../groups/group-store.js';
import type { MossStore } from '../moss-store.js';
import { hubStyles, mossStyles } from '../shared-styles.js';
import './installed-game-card.js';
import './joinable-game-card.js';
import type { JoinableGame } from './joinable-game-card.js';

/** The front page of a party: what it is, and the games that it plays. */
@localized()
@customElement('party-overview')
export class PartyOverview extends LitElement {
  @consume({ context: mossStoreContext, subscribe: true })
  private _mossStore!: MossStore;

  @consume({ context: groupStoreContext, subscribe: true })
  private _groupStore!: GroupStore;

  @property({ attribute: false })
  groupProfile!: GroupProfile;

  /** Whether I may add games to this party. */
  @property({ type: Boolean })
  canAdd = false;

  /** Games that other members added and that I do not have yet. */
  @property({ attribute: false })
  joinable: JoinableGame[] = [];

  /** The base64 hash of the game that is being installed. */
  @property({ attribute: false })
  installing: string | undefined;

  private _games = new StoreSubscriber(
    this,
    () =>
      pipe(this._groupStore.allMyRunningApplets, (applets) =>
        sliceAndJoin(this._mossStore.appletStores as GetonlyMap<any, any>, applets),
      ) as AsyncReadable<ReadonlyMap<EntryHash, AppletStore>>,
    () => [this._groupStore],
  );

  private _toolMetaData = new StoreSubscriber(
    this,
    () => this._groupStore.groupAppletsMetaData,
    () => [this._groupStore],
  );

  private requestAdd() {
    this.dispatchEvent(
      new CustomEvent('add-tool-requested', {
        detail: { groupHash: this._groupStore.groupDnaHash },
        bubbles: true,
        composed: true,
      }),
    );
  }

  private requestInstall(game: JoinableGame) {
    this.dispatchEvent(new CustomEvent('install-game', { detail: game.appletHash }));
  }

  private launch(appletHash: EntryHash) {
    this.dispatchEvent(
      new CustomEvent('applet-selected', {
        detail: { groupDnaHash: this._groupStore.groupDnaHash, appletHash },
        bubbles: true,
        composed: true,
      }),
    );
  }

  private renderGames() {
    const games = this._games.value;
    if (games.status === 'pending') return html`<p class="game-card-note">${msg('Loading...')}</p>`;
    if (games.status === 'error') {
      return html`<display-error
        .headline=${msg('Error displaying the Tools')}
        .error=${games.error}
      ></display-error>`;
    }
    if (games.value.size === 0 && this.joinable.length === 0) {
      return html`
        <div class="hub-card empty">
          <p class="hub-heading">${msg('No games yet')}</p>
          <p class="game-card-note">
            ${this.canAdd
              ? msg('Add one from the store, and everyone in the party can play it.')
              : msg('Games that are added to this party appear here.')}
          </p>
        </div>
      `;
    }
    return html`
      <div class="game-grid">
        ${[...games.value.entries()].map(
          ([hash, store]) => html`
            <installed-game-card
              .appletStore=${store}
              .name=${toolNameFromStatus(
                this._toolMetaData.value,
                encodeHashToBase64(hash),
                store.applet,
              )}
              @launch=${() => this.launch(hash)}
            ></installed-game-card>
          `,
        )}
        ${this.joinable.map((game) => {
          const hash = encodeHashToBase64(game.appletHash);
          return html`
            <joinable-game-card
              .game=${game}
              .groupStore=${this._groupStore}
              ?installing=${this.installing === hash}
              ?disabled=${!!this.installing}
              @install=${() => this.requestInstall(game)}
            ></joinable-game-card>
          `;
        })}
      </div>
    `;
  }

  render() {
    const games = this._games.value;
    return html`
      <section class="hub-card hero">
        <div style="flex: 1; min-width: 0;">
          <div class="eyebrow">${msg('Shared gaming party')}</div>
          <h1 class="display-font">${this.groupProfile.name}</h1>
        </div>
        ${this.canAdd
          ? html`<button class="hub-outline-button" @click=${() => this.requestAdd()}>
              <sl-icon .src=${wrapPathInSvg(mdiPlus)}></sl-icon>${msg('Install from store')}
            </button>`
          : ''}
      </section>
      <div class="row items-center games-header">
        <h2 class="hub-heading">${msg('Installed games')}</h2>
        ${games.status === 'complete' && games.value.size > 0
          ? html`<span class="game-card-note" style="margin-left: auto;">
              <sl-icon .src=${wrapPathInSvg(mdiPlay)}></sl-icon> ${games.value.size}
            </span>`
          : ''}
      </div>
      ${this.renderGames()}
    `;
  }

  static styles = [
    mossStyles,
    hubStyles,
    css`
      :host {
        display: block;
        padding: 24px;
        color: var(--moss-color-text);
      }
      .hero {
        display: flex;
        align-items: center;
        gap: 20px;
        padding: 24px;
      }
      .eyebrow {
        font-size: 12px;
        font-weight: 500;
        color: var(--moss-color-accent);
      }
      h1 {
        margin: 4px 0 0;
        font-size: 24px;
        overflow-wrap: anywhere;
      }
      .games-header {
        margin: 32px 0 14px;
      }
      .empty {
        padding: 36px 20px;
        text-align: center;
      }
      .empty p {
        margin: 4px 0;
      }
    `,
  ];
}
