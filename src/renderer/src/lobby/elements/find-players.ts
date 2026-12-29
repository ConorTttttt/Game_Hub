import { consume } from '@lit/context';
import { localized, msg, str } from '@lit/localize';
import { StoreSubscriber } from '@holochain-open-dev/stores';
import { notifyError, wrapPathInSvg } from '@holochain-open-dev/elements';
import { mdiAccountCancelOutline, mdiBullhornOutline } from '@mdi/js';
import type { ToolCompatibilityId } from '@theweave/moss-types';
import { css, html, LitElement } from 'lit';
import { customElement, query } from 'lit/decorators.js';

import '@shoelace-style/shoelace/dist/components/icon/icon.js';
import '@shoelace-style/shoelace/dist/components/spinner/spinner.js';
import '@shoelace-style/shoelace/dist/components/tooltip/tooltip.js';

import { mossStoreContext } from '../../context.js';
import type { MossStore } from '../../moss-store.js';
import { hubStyles, mossStyles } from '../../shared-styles.js';
import type { LobbyState } from '../lobby-store.js';
import {
  rankGames,
  visibleAdverts,
  type GameDemand,
  type LobbyAdvert,
  type OnlinePlayer,
} from '../lobby-view.js';
import './advert-dialog.js';
import type { AdvertDialog } from './advert-dialog.js';

/** Who is around, what they would play, and adverts for games, across all games of the store. */
@localized()
@customElement('find-players')
export class FindPlayers extends LitElement {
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

  @query('#nickname')
  private _nickname: HTMLInputElement | undefined;

  @query('advert-dialog')
  private _advertDialog!: AdvertDialog;

  private async run(action: () => Promise<void>) {
    try {
      await action();
    } catch (e) {
      console.error('[lobby]', e);
      notifyError(msg('That did not work. Try again in a moment.'));
    }
  }

  private gameTitle(game: ToolCompatibilityId): string {
    return this._games.value[game]?.toolInfoAndVersions.title ?? '';
  }

  private gameTitles(games: ToolCompatibilityId[]): string {
    return games
      .map((game) => this.gameTitle(game))
      .filter((title) => title)
      .join(', ');
  }

  private icon(game: ToolCompatibilityId) {
    return html`<img
      class="cover"
      src=${this._games.value[game]?.toolInfoAndVersions.icon}
      alt=""
    />`;
  }

  private renderJoin(state: LobbyState) {
    const connecting = state.status === 'connecting';
    const name =
      state.settings.nickname || this._mossStore.persistedStore.personas.value()[0]?.nickname;
    return html`
      <section class="hub-card join">
        <h2 class="hub-heading">${msg('See who is up for a game')}</h2>
        <p>
          ${msg(
            'The lobby is public. While you are in it, other players see your nickname, the games you would play and the store game you are in. They do not see your parties.',
          )}
        </p>
        <form
          class="row items-center"
          @submit=${(e: Event) => {
            e.preventDefault();
            void this.run(() => this._mossStore.lobby.goOnline(this._nickname!.value));
          }}
        >
          <input
            id="nickname"
            class="field"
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
        ${state.status === 'failed'
          ? html`<p class="problem" role="alert">${msg('The lobby could not be reached.')}</p>`
          : ''}
      </section>
    `;
  }

  private renderGame(demand: GameDemand, state: LobbyState) {
    const interested = state.settings.games.includes(demand.game);
    const facts = [
      demand.free > 0 ? msg(str`${demand.free} up for it`) : '',
      demand.playing > 0 ? msg(str`${demand.playing} playing`) : '',
      demand.adverts > 0 ? msg(str`Adverts: ${demand.adverts}`) : '',
    ].filter((fact) => fact);
    return html`
      <li class="hub-card entry" data-game=${this.gameTitle(demand.game)}>
        ${this.icon(demand.game)}
        <div class="text">
          <strong>${this.gameTitle(demand.game)}</strong>
          <span class="game-card-note ${demand.free + demand.adverts > 0 ? 'busy' : ''}"
            >${facts.join(' · ') || msg('Nobody right now')}</span
          >
        </div>
        <button
          class="hub-pill ${interested ? 'selected' : ''}"
          aria-pressed=${interested ? 'true' : 'false'}
          @click=${() =>
            this.run(() => this._mossStore.lobby.setInterest(demand.game, !interested))}
        >
          ${msg('I would play')}
        </button>
        <sl-tooltip content=${msg('Post an advert')}>
          <button
            class="hub-outline-button"
            aria-label=${msg('Post an advert')}
            @click=${() => this._advertDialog.show(demand.game)}
          >
            <sl-icon .src=${wrapPathInSvg(mdiBullhornOutline)}></sl-icon>
          </button>
        </sl-tooltip>
      </li>
    `;
  }

  private when(advert: LobbyAdvert): string {
    if (!advert.startsAt || advert.startsAt <= Date.now()) return msg('Now');
    return new Intl.DateTimeFormat(this._mossStore.persistedStore.locale.value(), {
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
    }).format(advert.startsAt);
  }

  private renderAdvertAction(advert: LobbyAdvert, state: LobbyState) {
    if (advert.author === state.myKey) {
      return html`<button
        class="hub-outline-button"
        ?disabled=${state.settingUp === advert.hash}
        @click=${() => this.run(() => this._mossStore.lobby.withdraw(advert.hash))}
      >
        ${msg('Withdraw')}
      </button>`;
    }
    switch (state.asked[advert.hash]) {
      case 'waiting':
        return html`<span class="game-card-note">${msg('Waiting for an answer')}</span>`;
      case 'joining':
        return html`<span class="game-card-note"
          ><sl-spinner></sl-spinner> ${msg('Joining the party')}</span
        >`;
      case 'joined':
        return html`<span class="game-card-note">${msg('Joined')}</span>`;
      case 'declined':
        return html`<span class="game-card-note">${msg('Not this time')}</span>`;
      default:
        return html`<button
          class="moss-button-play"
          @click=${() => this.run(() => this._mossStore.lobby.ask(advert))}
        >
          ${msg('Ask to join')}
        </button>`;
    }
  }

  private renderAdvert(advert: LobbyAdvert, state: LobbyState) {
    return html`
      <li class="hub-card entry advert">
        ${this.icon(advert.game)}
        <div class="text">
          <strong>${this.gameTitle(advert.game)}</strong>
          <span class="game-card-note"
            >${advert.nickname} · ${this.when(advert)} ·
            ${msg(str`Players wanted: ${advert.players}`)}</span
          >
          ${advert.note ? html`<span class="note">${advert.note}</span>` : ''}
        </div>
        ${this.renderAdvertAction(advert, state)}
      </li>
    `;
  }

  private renderPlayer(player: OnlinePlayer) {
    const inGame = player.playing && this.gameTitle(player.playing);
    const games = this.gameTitles(player.games);
    return html`
      <li class="player">
        <span class="dot ${inGame ? 'playing' : ''}"></span>
        <div class="text">
          <strong>${player.nickname}</strong>
          <span class="game-card-note"
            >${inGame
              ? msg(str`In ${inGame}`)
              : games
                ? msg(str`Up for ${games}`)
                : msg('Looking around')}</span
          >
        </div>
        <sl-tooltip content=${msg('Block this player')}>
          <button
            class="hub-outline-button block"
            aria-label=${msg(str`Block ${player.nickname}`)}
            @click=${() => this._mossStore.lobby.block(player.agent)}
          >
            <sl-icon .src=${wrapPathInSvg(mdiAccountCancelOutline)}></sl-icon>
          </button>
        </sl-tooltip>
      </li>
    `;
  }

  private renderLobby(state: LobbyState) {
    const known = Object.keys(this._games.value);
    const adverts = visibleAdverts(state.adverts, {
      now: Date.now(),
      knownGames: new Set(known),
      blocked: state.settings.blocked,
    });
    const blocked = state.settings.blocked.length;
    return html`
      <div class="columns">
        <div class="main">
          <header>
            <h2 class="hub-heading">${msg('Adverts')}</h2>
            <button class="moss-button-play" @click=${() => this._advertDialog.show()}>
              <sl-icon .src=${wrapPathInSvg(mdiBullhornOutline)}></sl-icon>${msg('Post an advert')}
            </button>
          </header>
          ${adverts.length > 0
            ? html`<ul class="adverts">
                ${adverts.map((advert) => this.renderAdvert(advert, state))}
              </ul>`
            : html`<p class="hub-card empty">
                ${msg('No adverts yet. Post one, and players who are up for the game hear of it.')}
              </p>`}
          <header><h2 class="hub-heading">${msg('Games with company')}</h2></header>
          <ul class="games">
            ${rankGames(known, state.online, adverts).map((demand) =>
              this.renderGame(demand, state),
            )}
          </ul>
        </div>
        <aside class="hub-card players">
          <header>
            <h2 class="hub-heading">${msg('Online now')}</h2>
            <span class="game-card-note">${state.online.length}</span>
          </header>
          ${state.online.length > 0
            ? html`<ul>
                ${state.online.map((player) => this.renderPlayer(player))}
              </ul>`
            : html`<p class="game-card-note">${msg('Nobody else is here at the moment.')}</p>`}
          <footer>
            <span class="game-card-note"
              >${msg(str`Others see you as ${state.settings.nickname}`)}</span
            >
            <button
              class="hub-outline-button"
              @click=${() => this.run(() => this._mossStore.lobby.goOffline())}
            >
              ${msg('Go offline')}
            </button>
            ${blocked > 0
              ? html`<button
                  class="hub-outline-button"
                  @click=${() => this._mossStore.lobby.unblockAll()}
                >
                  ${msg(str`Unblock all (${blocked})`)}
                </button>`
              : ''}
          </footer>
        </aside>
      </div>
      <advert-dialog></advert-dialog>
    `;
  }

  render() {
    const state = this._lobby.value;
    return state.status === 'on' ? this.renderLobby(state) : this.renderJoin(state);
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
      ul {
        list-style: none;
        margin: 0;
        padding: 0;
      }
      .join {
        max-width: 560px;
        margin: 40px auto;
        padding: 32px;
      }
      .join p {
        margin: 12px 0 20px;
        font-size: 14px;
        line-height: 1.5;
        color: var(--moss-color-text-muted);
      }
      .join form {
        gap: 12px;
      }
      .field {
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
      .join .problem {
        margin: 12px 0 0;
        color: var(--moss-color-danger);
      }
      .columns {
        display: grid;
        grid-template-columns: minmax(0, 1fr) 280px;
        gap: 24px;
        align-items: start;
      }
      header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        min-height: 40px;
        margin-bottom: 12px;
      }
      .adverts,
      .empty {
        margin-bottom: 28px;
      }
      .empty {
        margin-top: 0;
        padding: 24px;
        text-align: center;
        font-size: 13px;
        color: var(--moss-color-text-muted);
      }
      .entry {
        display: flex;
        align-items: center;
        gap: 12px;
        padding: 10px 14px 10px 10px;
        margin-bottom: 8px;
      }
      .cover {
        flex: 0 0 auto;
        width: 52px;
        height: 52px;
        border-radius: 10px;
        object-fit: cover;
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
      .busy {
        color: var(--moss-color-success);
      }
      .players {
        padding: 16px;
      }
      .player {
        display: flex;
        align-items: center;
        gap: 10px;
        padding: 6px 0;
      }
      .dot {
        flex: 0 0 auto;
        width: 9px;
        height: 9px;
        border-radius: 50%;
        background: var(--moss-color-success);
      }
      .dot.playing {
        background: var(--moss-color-accent);
      }
      .block {
        padding: 0 8px;
        border-color: transparent;
        color: var(--moss-color-text-muted);
      }
      footer {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 8px;
        margin-top: 16px;
        padding-top: 16px;
        border-top: 1px solid var(--moss-color-border);
      }
      footer .game-card-note {
        flex: 1 0 100%;
      }
      @media (max-width: 1000px) {
        .columns {
          grid-template-columns: minmax(0, 1fr);
        }
      }
    `,
  ];
}
