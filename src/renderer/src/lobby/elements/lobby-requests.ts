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
import type { ClanInvite } from '../../clans/clan-store.js';
import { modeTitle } from '../../open-matches/elements/mode-labels.js';
import { showOpenMatches } from '../../open-matches/open-matches-event.js';
import type { ListedMatch } from '../../open-matches/open-matches.js';
import type { FriendRequest } from '../friends.js';
import { findAdvert, type JoinRequest } from '../lobby-store.js';
import type { LobbyAdvert } from '../lobby-view.js';

/** Requests to join my adverts, friend requests and invitations, also to matches and clans. Lies over every page, because I may be in another game. */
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

  private _matches = new StoreSubscriber(
    this,
    () => this._mossStore.openMatches.state,
    () => [this._mossStore],
  );

  private _clans = new StoreSubscriber(
    this,
    () => this._mossStore.clans.state,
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

  private gameTitle(hash: string): string {
    const advert = findAdvert(this._lobby.value, hash);
    return (advert && this._games.value[advert.game]?.toolInfoAndVersions.title) ?? '';
  }

  private async run(
    action: () => Promise<void>,
    problem = msg('That did not work. Try again in a moment.'),
  ) {
    try {
      await action();
    } catch (e) {
      console.error('[lobby]', e);
      notifyError(problem);
    }
  }

  private renderRequest(request: JoinRequest) {
    const { lobby } = this._mossStore;
    return html`
      <div class="hub-card request" role="alert">
        <span class="text">
          <strong>${this._mask.value(request.nickname)}</strong>
          ${msg(str`wants to play ${this.gameTitle(request.advert)}`)}
        </span>
        <button class="hub-outline-button" @click=${() => this.run(() => lobby.decline(request))}>
          ${msg('Decline')}
        </button>
        <button
          class="moss-button-play"
          @click=${() =>
            this.run(() => lobby.accept(request), msg('The party could not be set up.'))}
        >
          ${msg('Accept')}
        </button>
      </div>
    `;
  }

  private renderFriendRequest(request: FriendRequest) {
    const { lobby } = this._mossStore;
    return html`
      <div class="hub-card request" role="alert">
        <span class="text">
          <strong>${this._mask.value(request.nickname)}</strong>
          ${msg('wants to be friends')}
          <span class="game-card-note"
            >${request.claim ? msg('From one of your parties') : msg('From the lobby')}</span
          >
        </span>
        <button
          class="hub-outline-button"
          @click=${() => this.run(() => lobby.declineFriend(request))}
        >
          ${msg('Decline')}
        </button>
        <button
          class="moss-button-play"
          @click=${() => this.run(() => lobby.acceptFriend(request))}
        >
          ${msg('Accept')}
        </button>
      </div>
    `;
  }

  private renderInvite(invite: LobbyAdvert) {
    const { lobby } = this._mossStore;
    const status = this._lobby.value.asked[invite.hash];
    if (status === 'joining') return nothing;
    return html`
      <div class="hub-card request" role="alert">
        <span class="text">
          <strong>${this._mask.value(invite.nickname)}</strong>
          ${msg(str`invites you to ${this.gameTitle(invite.hash)}`)}
          ${status === 'failed'
            ? html`<span class="game-card-note"
                >${msg('Joining did not work. You can try again.')}</span
              >`
            : nothing}
        </span>
        ${status === 'waiting'
          ? html`<sl-spinner></sl-spinner>
              <span class="game-card-note">${msg('Party is being set up')}</span>`
          : html`<button
                class="hub-outline-button"
                @click=${() => this.run(() => lobby.declineInvite(invite))}
              >
                ${msg('Not now')}
              </button>
              <button class="moss-button-play" @click=${() => this.run(() => lobby.ask(invite))}>
                ${msg('Join')}
              </button>`}
      </div>
    `;
  }

  private async joinMatch(match: ListedMatch) {
    await this._mossStore.quickMatch.cancelSearch();
    await this._mossStore.openMatches.join(match);
    showOpenMatches();
  }

  private renderMatchInvite(match: ListedMatch) {
    const { nickname, mode, game, taken, most, sameVersion } = match;
    const title = this._games.value[game]?.toolInfoAndVersions.title ?? '';
    const problem = !sameVersion
      ? msg('Other version of the game')
      : taken >= most
        ? msg('Full')
        : undefined;
    return html`
      <div class="hub-card request" role="alert">
        <span class="text">
          <strong>${this._mask.value(nickname)}</strong>
          ${msg('invites you to a match')}
          <span class="game-card-note">
            ${title} · ${modeTitle(mode)} · ${problem ?? msg(str`${taken} of ${most} players`)}
          </span>
        </span>
        <button
          class="hub-outline-button"
          @click=${() => this.run(() => this._mossStore.openMatches.declineInvite(match))}
        >
          ${msg('Not now')}
        </button>
        ${problem
          ? nothing
          : html`<button
              class="moss-button-play"
              @click=${() => this.run(() => this.joinMatch(match))}
            >
              ${msg('Join')}
            </button>`}
      </div>
    `;
  }

  private renderClanInvite({ id, nickname, name, tag, status }: ClanInvite) {
    const { clans } = this._mossStore;
    const inClan = !!this._clans.value.settings.mine;
    return html`
      <div class="hub-card request" role="alert">
        <span class="text">
          <strong>${this._mask.value(nickname)}</strong>
          ${msg(str`invites you to the clan [${this._mask.value(tag)}] ${this._mask.value(name)}`)}
          ${status === 'failed'
            ? html`<span class="game-card-note"
                >${msg('Joining did not work. You can try again.')}</span
              >`
            : inClan
              ? html`<span class="game-card-note">${msg('To join, first leave your clan.')}</span>`
              : nothing}
        </span>
        ${status === 'joining'
          ? html`<sl-spinner></sl-spinner>`
          : html`<button
                class="hub-outline-button"
                @click=${() => this.run(() => clans.decline(id))}
              >
                ${msg('Not now')}
              </button>
              ${inClan
                ? nothing
                : html`<button
                    class="moss-button-play"
                    @click=${() => this.run(() => clans.accept(id))}
                  >
                    ${msg('Join')}
                  </button>`}`}
      </div>
    `;
  }

  render() {
    const { requests, settingUp, asked, friendRequests, invites } = this._lobby.value;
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
      ${invites.map((invite) => this.renderInvite(invite))}
      ${this._matches.value.invites.map((match) => this.renderMatchInvite(match))}
      ${this._clans.value.invites.map((invite) => this.renderClanInvite(invite))}
      ${friendRequests.map((request) => this.renderFriendRequest(request))}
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
