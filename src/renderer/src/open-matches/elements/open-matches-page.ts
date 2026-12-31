import { consume } from '@lit/context';
import { localized, msg, str } from '@lit/localize';
import { StoreSubscriber } from '@holochain-open-dev/stores';
import { notifyError, wrapPathInSvg } from '@holochain-open-dev/elements';
import { mdiAccountCancelOutline, mdiShieldAlertOutline, mdiShieldCheckOutline } from '@mdi/js';
import { css, html, LitElement, nothing } from 'lit';
import { customElement, state } from 'lit/decorators.js';

import '@shoelace-style/shoelace/dist/components/icon/icon.js';
import '@shoelace-style/shoelace/dist/components/tooltip/tooltip.js';

import { mossStoreContext } from '../../context.js';
import type { HideAddressInfo } from '../../electron-api.js';
import '../../lobby/elements/lobby-join.js';
import type { MossStore } from '../../moss-store.js';
import { openSafetyDialog } from '../../safety/open-safety.js';
import { hubStyles, mossStyles } from '../../shared-styles.js';
import type { ListedMatch } from '../open-matches.js';
import './host-match-form.js';
import './match-room.js';
import { modeTitle } from './mode-labels.js';

/** Matches that anybody in the lobby can join, without a code or an invitation. */
@localized()
@customElement('open-matches-page')
export class OpenMatchesPage extends LitElement {
  @consume({ context: mossStoreContext, subscribe: true })
  private _mossStore!: MossStore;

  private _lobby = new StoreSubscriber(
    this,
    () => this._mossStore.lobby.state,
    () => [this._mossStore],
  );

  private _state = new StoreSubscriber(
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

  @state()
  private _privacy: HideAddressInfo | undefined;

  connectedCallback() {
    super.connectedCallback();
    window.electronAPI
      .getHideAddress()
      .then((info) => (this._privacy = info))
      .catch((e) => console.warn('[open matches]', e));
  }

  private async join(match: ListedMatch) {
    try {
      await this._mossStore.quickMatch.cancelSearch();
      await this._mossStore.openMatches.join(match);
    } catch (e) {
      console.error('[open matches]', e);
      notifyError(msg('That did not work. Try again in a moment.'));
    }
  }

  /** Says what is true now, because players decide by it whether to go in. */
  private renderPrivacy() {
    if (!this._privacy) return nothing;
    const { saved, lobbyRunning } = this._privacy;
    const [icon, text] = !saved
      ? [
          mdiShieldAlertOutline,
          msg(
            'Players you meet can see your IP address. You can hide it under Services, Hide my IP address.',
          ),
        ]
      : lobbyRunning
        ? [mdiShieldCheckOutline, msg('Other players cannot see your IP address.')]
        : [
            mdiShieldAlertOutline,
            msg(
              'Other players can still find out your IP address while you are in the lobby or in a party. Only the fast connections of some games hide it so far.',
            ),
          ];
    return html`<p class="privacy game-card-note">
      <sl-icon .src=${wrapPathInSvg(icon)}></sl-icon>${text}
    </p>`;
  }

  private renderAction(match: ListedMatch, busy: boolean) {
    if (!match.sameVersion) {
      return html`<span class="game-card-note">${msg('Other version of the game')}</span>`;
    }
    if (match.taken >= match.most) {
      return html`<span class="game-card-note">${msg('Full')}</span>`;
    }
    const name = this._mask.value(match.nickname);
    return html`<button
      class="moss-button-play"
      aria-label=${match.approve
        ? msg(str`Ask to join the match of ${name}`)
        : msg(str`Join the match of ${name}`)}
      ?disabled=${busy}
      @click=${() => this.join(match)}
    >
      ${match.approve ? msg('Ask to join') : msg('Join')}
    </button>`;
  }

  private renderMatch(match: ListedMatch, busy: boolean) {
    const { host: agent, nickname, game, mode, taken, most } = match;
    const { icon, title } = this._games.value[game].toolInfoAndVersions;
    const name = this._mask.value(nickname);
    return html`
      <li class="hub-card">
        <img src=${icon} alt="" />
        <div class="text">
          <strong>${modeTitle(mode)}</strong>
          <span class="game-card-note">${title} · ${name}</span>
        </div>
        <span class="places game-card-note">${msg(str`${taken} of ${most} players`)}</span>
        ${this.renderAction(match, busy)}
        <sl-tooltip content=${msg('Block or report')}>
          <button
            class="hub-outline-button"
            aria-label=${msg(str`Block or report ${name}`)}
            @click=${() => openSafetyDialog({ place: 'lobby', agent, nickname, said: [] })}
          >
            <sl-icon .src=${wrapPathInSvg(mdiAccountCancelOutline)}></sl-icon>
          </button>
        </sl-tooltip>
      </li>
    `;
  }

  render() {
    if (this._lobby.value.status !== 'on') {
      return html`<lobby-join></lobby-join>${this.renderPrivacy()}`;
    }
    const { matches, hosting, joining, playing, hostingFailed } = this._state.value;
    const busy = !!playing || !!hosting || (!!joining && joining.status !== 'over');
    return html`
      <div class="columns">
        <div>
          <h2 class="hub-heading">${msg('Join a match')}</h2>
          ${matches.length > 0
            ? html`<ul>
                ${matches.map((match) => this.renderMatch(match, busy))}
              </ul>`
            : html`<p class="hub-card empty">
                ${msg('No open matches right now. Open one, and players in the lobby see it here.')}
              </p>`}
        </div>
        <aside>
          ${hosting || joining
            ? html`<match-room></match-room>`
            : playing
              ? html`<p class="hub-card empty">
                  ${msg('You are in a match. Leave it to open or join another one.')}
                </p>`
              : html`<host-match-form></host-match-form>`}
          ${hostingFailed && !hosting
            ? html`<p class="problem" role="alert">${msg('Your match could not be set up.')}</p>`
            : nothing}
          ${this.renderPrivacy()}
        </aside>
      </div>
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
      .columns {
        display: grid;
        grid-template-columns: minmax(0, 1fr) 360px;
        gap: 24px;
        align-items: start;
      }
      @media (max-width: 1100px) {
        .columns {
          grid-template-columns: minmax(0, 1fr);
        }
        aside {
          order: -1;
        }
      }
      ul {
        list-style: none;
        margin: 12px 0 0;
        padding: 0;
      }
      li {
        display: flex;
        align-items: center;
        gap: 12px;
        padding: 10px 14px 10px 10px;
        margin-bottom: 8px;
      }
      img {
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
      .places {
        white-space: nowrap;
      }
      li .moss-button-play {
        height: 34px;
      }
      .empty {
        margin: 12px 0 0;
        padding: 24px;
        text-align: center;
        font-size: 13px;
        color: var(--moss-color-text-muted);
      }
      .privacy {
        display: flex;
        gap: 8px;
        margin: 12px 4px 0;
        line-height: 1.4;
      }
      .privacy sl-icon {
        flex: 0 0 auto;
        font-size: 18px;
      }
      .problem {
        font-size: 13px;
        color: var(--moss-color-danger);
      }
    `,
  ];
}
