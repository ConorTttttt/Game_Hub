import { consume } from '@lit/context';
import { localized, msg, str } from '@lit/localize';
import { StoreSubscriber } from '@holochain-open-dev/stores';
import { notifyError, wrapPathInSvg } from '@holochain-open-dev/elements';
import { mdiAccountRemoveOutline, mdiQrcode } from '@mdi/js';
import { css, html, LitElement } from 'lit';
import { customElement, query, state } from 'lit/decorators.js';

import '@shoelace-style/shoelace/dist/components/icon/icon.js';
import '@shoelace-style/shoelace/dist/components/tooltip/tooltip.js';

import { mossStoreContext } from '../../context.js';
import type { MossStore } from '../../moss-store.js';
import { hubStyles, mossStyles } from '../../shared-styles.js';
import '../../ui/moss-dialog.js';
import type { MossDialog } from '../../ui/moss-dialog.js';
import type { Friend } from '../friends.js';
import type { LobbyState } from '../lobby-store.js';
import { sortFriends, type FriendInView, type OnlinePlayer } from '../lobby-view.js';
import './friend-code-dialog.js';
import type { FriendCodeDialog } from './friend-code-dialog.js';
import './invite-dialog.js';
import type { InviteDialog } from './invite-dialog.js';
import './lobby-join.js';
import './my-status.js';

/** My friends: who is here now, what they play, and a way to invite them. */
@localized()
@customElement('friends-list')
export class FriendsList extends LitElement {
  @consume({ context: mossStoreContext, subscribe: true })
  private _mossStore!: MossStore;

  private _lobby = new StoreSubscriber(
    this,
    () => this._mossStore.lobby.state,
    () => [this._mossStore],
  );

  private _matches = new StoreSubscriber(
    this,
    () => this._mossStore.openMatches.state,
    () => [this._mossStore],
  );

  private _games = new StoreSubscriber(
    this,
    () => this._mossStore.storeGames,
    () => [this._mossStore],
  );

  private _mask = new StoreSubscriber(
    this,
    () => this._mossStore.safety.mask,
    () => [this._mossStore],
  );

  @query('invite-dialog')
  private _inviteDialog!: InviteDialog;

  @query('friend-code-dialog')
  private _codeDialog!: FriendCodeDialog;

  @query('moss-dialog')
  private _removeDialog!: MossDialog;

  /** The friend whom I am about to remove. */
  @state()
  private _removing: Friend | undefined;

  private async removeFriend() {
    this._removeDialog.hide();
    try {
      await this._mossStore.lobby.removeFriend(this._removing!.agent);
    } catch (e) {
      console.error('[lobby]', e);
      notifyError(msg('That did not work. Try again in a moment.'));
    }
  }

  private gameTitle(game: string): string {
    return this._games.value[game]?.toolInfoAndVersions.title ?? '';
  }

  private doing(player: OnlinePlayer): string {
    const playing = player.playing && this.gameTitle(player.playing);
    if (playing) return msg(str`In ${playing}`);
    if (player.away) return msg('Away');
    const games = player.games
      .map((game) => this.gameTitle(game))
      .filter((title) => title)
      .join(', ');
    return games ? msg(str`Up for ${games}`) : msg('Online');
  }

  private note({ friend, player }: FriendInView, state: LobbyState): string {
    if (friend.state === 'asked') return msg('Waiting for them to accept');
    if (player) return this.doing(player);
    return state.status === 'on' ? msg('Offline') : '';
  }

  private async inviteToMatch({ agent, nickname }: OnlinePlayer) {
    try {
      await this._mossStore.openMatches.invite(agent, nickname);
    } catch (e) {
      console.error('[lobby]', e);
      notifyError(msg('The invitation could not be sent.'));
    }
  }

  private renderInvite(player: OnlinePlayer, state: LobbyState) {
    const { hosting } = this._matches.value;
    if (hosting) {
      const invitation = hosting.invited.find((i) => i.agent === player.agent);
      const guest = hosting.guests.some((g) => g.agent === player.agent);
      if (guest || (invitation && !invitation.declined)) {
        return html`<span class="game-card-note"
          >${guest ? msg('In your match') : msg('Invited to your match')}</span
        >`;
      }
      return html`<button class="moss-button-play" @click=${() => this.inviteToMatch(player)}>
        ${msg('Invite to my match')}
      </button>`;
    }
    const sent = state.sentInvites.find((i) => i.to === player.agent);
    if (sent?.status === 'waiting') {
      return html`<span class="game-card-note"
        >${msg(str`Invited to ${this.gameTitle(sent.advert.game)}`)}</span
      >`;
    }
    return html`<button class="moss-button-play" @click=${() => this._inviteDialog.show(player)}>
      ${msg('Invite to play')}
    </button>`;
  }

  private renderFriend(view: FriendInView, state: LobbyState) {
    const { friend, player } = view;
    return html`
      <li class="hub-card friend ${player ? 'online' : ''}">
        <span
          class="dot ${player ? (player.away ? 'away' : player.playing ? 'playing' : 'free') : ''}"
        ></span>
        <div class="text">
          <strong>${this._mask.value(friend.nickname)}</strong>
          <span class="game-card-note">${this.note(view, state)}</span>
          ${player?.text
            ? html`<span class="status-text">${this._mask.value(player.text)}</span>`
            : ''}
        </div>
        ${player ? this.renderInvite(player, state) : ''}
        <sl-tooltip content=${msg('Remove friend')}>
          <button
            class="hub-outline-button remove"
            aria-label=${msg(str`Remove ${this._mask.value(friend.nickname)}`)}
            @click=${() => {
              this._removing = friend;
              this._removeDialog.show();
            }}
          >
            <sl-icon .src=${wrapPathInSvg(mdiAccountRemoveOutline)}></sl-icon>
          </button>
        </sl-tooltip>
      </li>
    `;
  }

  render() {
    const state = this._lobby.value;
    const friends = sortFriends(state.settings.friends, state.online);
    return html`
      ${state.status === 'on'
        ? html`<my-status class="hub-card"></my-status>
            <div class="codes">
              <button class="hub-outline-button" @click=${() => this._codeDialog.show()}>
                <sl-icon .src=${wrapPathInSvg(mdiQrcode)}></sl-icon>${msg('Friend codes')}
              </button>
            </div>`
        : html`<lobby-join></lobby-join>`}
      ${friends.length > 0
        ? html`<ul>
            ${friends.map((friend) => this.renderFriend(friend, state))}
          </ul>`
        : html`<div class="hub-card empty">
            <h2 class="hub-heading">${msg('No friends yet')}</h2>
            <p>
              ${msg(
                'Add players from Find players, exchange friend codes, or open the profile of a member in one of your parties. Once they accept, you see here when they are online and can invite them to a game.',
              )}
            </p>
          </div>`}
      <friend-code-dialog></friend-code-dialog>
      <invite-dialog></invite-dialog>
      <moss-dialog width="480px" contentPadding="32px 40px">
        <span slot="header">${msg('Remove friend')}</span>
        <div slot="content">
          <p>
            ${msg(
              str`${this._removing?.nickname ?? ''} is removed from your list, and you from theirs.`,
            )}
          </p>
          <button class="moss-button" @click=${() => this.removeFriend()}>${msg('Remove')}</button>
        </div>
      </moss-dialog>
    `;
  }

  static styles = [
    mossStyles,
    hubStyles,
    css`
      :host {
        display: block;
        max-width: 760px;
        margin: 0 auto;
        padding: 24px;
        color: var(--moss-color-text);
      }
      ul {
        list-style: none;
        margin: 0;
        padding: 0;
      }
      .friend {
        display: flex;
        align-items: center;
        gap: 12px;
        min-height: 66px;
        padding: 10px 14px;
        margin-bottom: 8px;
      }
      .friend:not(.online) strong {
        color: var(--moss-color-text-muted);
      }
      .text {
        display: flex;
        flex-direction: column;
        flex: 1;
        min-width: 0;
        gap: 2px;
        font-size: 14px;
        overflow-wrap: anywhere;
      }
      .codes {
        display: flex;
        justify-content: flex-end;
        margin-bottom: 12px;
      }
      .status-text {
        font-size: 13px;
      }
      my-status {
        padding: 16px;
        margin-bottom: 20px;
      }
      .dot {
        flex: 0 0 auto;
        width: 9px;
        height: 9px;
        border-radius: 50%;
        background: var(--moss-color-border);
      }
      .dot.free {
        background: var(--moss-color-success);
      }
      .dot.away {
        background: var(--moss-color-warning);
      }
      .dot.playing {
        background: var(--moss-color-accent);
      }
      .remove {
        padding: 0 8px;
        border-color: transparent;
        color: var(--moss-color-text-muted);
      }
      .empty {
        padding: 36px 24px;
        text-align: center;
      }
      .empty p {
        max-width: 480px;
        margin: 8px auto 0;
        font-size: 14px;
        line-height: 1.5;
        color: var(--moss-color-text-muted);
      }
      moss-dialog p {
        margin: 0 0 20px;
        font-size: 14px;
      }
    `,
  ];
}
