import { consume } from '@lit/context';
import { localized, msg, str } from '@lit/localize';
import { StoreSubscriber } from '@holochain-open-dev/stores';
import { notifyError, wrapPathInSvg } from '@holochain-open-dev/elements';
import { mdiCheck } from '@mdi/js';
import type { ToolCompatibilityId } from '@theweave/moss-types';
import { css, html, LitElement } from 'lit';
import { customElement, query, state } from 'lit/decorators.js';

import '@shoelace-style/shoelace/dist/components/icon/icon.js';

import { mossStoreContext } from '../../context.js';
import type { MossStore } from '../../moss-store.js';
import { hubStyles, mossStyles } from '../../shared-styles.js';
import '../../ui/moss-dialog.js';
import type { MossDialog } from '../../ui/moss-dialog.js';
import type { OnlinePlayer } from '../lobby-view.js';

/** Picks the game for an invitation, with those that the friend would play at the top. */
@localized()
@customElement('invite-dialog')
export class InviteDialog extends LitElement {
  @consume({ context: mossStoreContext, subscribe: true })
  private _mossStore!: MossStore;

  private _games = new StoreSubscriber(
    this,
    () => this._mossStore.storeGames,
    () => [this._mossStore],
  );

  @query('moss-dialog')
  private _dialog!: MossDialog;

  @state()
  private _friend: OnlinePlayer | undefined;

  show(friend: OnlinePlayer) {
    this._friend = friend;
    this._dialog.show();
  }

  private async invite(game: ToolCompatibilityId) {
    this._dialog.hide();
    try {
      await this._mossStore.lobby.invite(this._friend!.agent, game);
    } catch (e) {
      console.error('[lobby]', e);
      notifyError(msg('The invitation could not be sent.'));
    }
  }

  render() {
    const wanted = new Set(this._friend?.games);
    const games = Object.entries(this._games.value).sort(
      ([a], [b]) => Number(wanted.has(b)) - Number(wanted.has(a)),
    );
    return html`
      <moss-dialog width="480px" contentPadding="32px 40px">
        <span slot="header">${msg(str`Invite ${this._friend?.nickname ?? ''}`)}</span>
        <div slot="content">
          <p class="game-card-note">
            ${msg('Pick a game. If they accept, you both get a new party with it.')}
          </p>
          <ul>
            ${games.map(
              ([
                id,
                {
                  toolInfoAndVersions: { title, icon },
                },
              ]) => html`
                <li>
                  <button @click=${() => this.invite(id)}>
                    <img src=${icon} alt="" />
                    <strong>${title}</strong>
                    ${wanted.has(id)
                      ? html`<span class="wanted">
                          <sl-icon .src=${wrapPathInSvg(mdiCheck)}></sl-icon>${msg('Up for it')}
                        </span>`
                      : ''}
                  </button>
                </li>
              `,
            )}
          </ul>
        </div>
      </moss-dialog>
    `;
  }

  static styles = [
    mossStyles,
    hubStyles,
    css`
      [slot='content'] {
        width: 380px;
      }
      p {
        margin: 0 0 16px;
      }
      ul {
        list-style: none;
        margin: 0;
        padding: 0;
        max-height: 360px;
        overflow-y: auto;
      }
      button {
        all: unset;
        box-sizing: border-box;
        display: flex;
        align-items: center;
        gap: 12px;
        width: 100%;
        padding: 8px;
        border-radius: 10px;
        font-size: 14px;
        cursor: pointer;
      }
      button:hover {
        background: var(--moss-color-surface-hover);
      }
      button:focus-visible {
        outline: 2px solid var(--moss-color-accent);
        outline-offset: -2px;
      }
      img {
        width: 44px;
        height: 44px;
        border-radius: 10px;
        object-fit: cover;
      }
      .wanted {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        margin-left: auto;
        font-size: 12px;
        color: var(--moss-color-success);
      }
    `,
  ];
}
