import { consume } from '@lit/context';
import { localized, msg, str } from '@lit/localize';
import { StoreSubscriber } from '@holochain-open-dev/stores';
import { notifyError, wrapPathInSvg } from '@holochain-open-dev/elements';
import { mdiShieldAlertOutline, mdiShieldCheckOutline } from '@mdi/js';
import { css, html, LitElement, nothing } from 'lit';
import { customElement, query, state } from 'lit/decorators.js';

import '@shoelace-style/shoelace/dist/components/icon/icon.js';
import '@shoelace-style/shoelace/dist/components/spinner/spinner.js';

import { mossStoreContext } from '../../context.js';
import '../../lobby/elements/lobby-join.js';
import type { MossStore } from '../../moss-store.js';
import { hubStyles, mossStyles } from '../../shared-styles.js';
import '../../ui/moss-dialog.js';
import type { MossDialog } from '../../ui/moss-dialog.js';
import type { ClanInvite, ClanState, ClanView } from '../clan-store.js';
import './clan-chat.js';
import './clan-form.js';
import type { ClanFormValue } from './clan-form.js';
import './clan-members.js';

/** My clan, or how to get into one. */
@localized()
@customElement('clan-page')
export class ClanPage extends LitElement {
  @consume({ context: mossStoreContext, subscribe: true })
  private _mossStore!: MossStore;

  private _clans = new StoreSubscriber(
    this,
    () => this._mossStore.clans.state,
    () => [this._mossStore],
  );

  private _lobby = new StoreSubscriber(
    this,
    () => this._mossStore.lobby.state,
    () => [this._mossStore],
  );

  private _mask = new StoreSubscriber(
    this,
    () => this._mossStore.safety.mask,
    () => [this._mossStore],
  );

  @query('#edit')
  private _editDialog!: MossDialog;

  @query('#leave')
  private _leaveDialog!: MossDialog;

  @state()
  private _addressHidden = false;

  connectedCallback() {
    super.connectedCallback();
    window.electronAPI
      .getHideAddress()
      .then(({ saved, lobbyRunning }) => (this._addressHidden = saved && lobbyRunning))
      .catch((e) => console.warn('[clan]', e));
  }

  private async run(action: () => Promise<void>) {
    try {
      await action();
    } catch (e) {
      console.error('[clan]', e);
      notifyError(msg('That did not work. Try again in a moment.'));
    }
  }

  private renderPrivacy() {
    return html`<div class="privacy game-card-note">
      <p>
        <sl-icon .src=${wrapPathInSvg(mdiShieldCheckOutline)}></sl-icon>
        ${msg(
          'A clan has its own private network. Only its members can see who is in it. Nobody can look it up.',
        )}
      </p>
      ${this._addressHidden
        ? nothing
        : html`<p>
            <sl-icon .src=${wrapPathInSvg(mdiShieldAlertOutline)}></sl-icon>
            ${msg('Members of a clan can still find out each other’s IP address.')}
          </p>`}
    </div>`;
  }

  private renderInvite({ id, nickname, name, tag, status }: ClanInvite) {
    const { clans } = this._mossStore;
    const [by, clan] = [this._mask.value(nickname), this._mask.value(name)];
    return html`
      <li class="hub-card row-card">
        <div class="text">
          <strong>[${this._mask.value(tag)}] ${clan}</strong>
          <span class="game-card-note"
            >${status === 'failed'
              ? msg('Joining did not work. You can try again.')
              : msg(str`${by} invites you`)}</span
          >
        </div>
        ${status === 'joining'
          ? html`<sl-spinner></sl-spinner>`
          : html`<button
                class="hub-outline-button"
                aria-label=${msg(str`Decline the invitation to ${clan}`)}
                @click=${() => this.run(() => clans.decline(id))}
              >
                ${msg('Not now')}
              </button>
              <button
                class="moss-button-play"
                aria-label=${msg(str`Join the clan ${clan}`)}
                @click=${() => this.run(() => clans.accept(id))}
              >
                ${msg('Join')}
              </button>`}
      </li>
    `;
  }

  private renderWithout({ busy, invites }: ClanState) {
    return html`
      <div class="columns">
        <section class="hub-card box">
          <h2 class="hub-heading">${msg('Create a clan')}</h2>
          <clan-form
            action=${msg('Create clan')}
            ?busy=${!!busy}
            @clan-form-submit=${({ detail }: CustomEvent<ClanFormValue>) =>
              this.run(() => this._mossStore.clans.create(detail.name, detail.tag, detail.about))}
          ></clan-form>
        </section>
        <div>
          <h2 class="hub-heading">${msg('Invitations')}</h2>
          ${invites.length > 0
            ? html`<ul>
                ${invites.map((invite) => this.renderInvite(invite))}
              </ul>`
            : html`<p class="hub-card empty">
                ${msg(
                  'To join a clan, its leader or an officer has to be your friend and invite you.',
                )}
              </p>`}
          ${this.renderPrivacy()}
        </div>
      </div>
    `;
  }

  private renderFriends(clan: ClanView, { sent, settings }: ClanState) {
    const { settings: lobby, online } = this._lobby.value;
    const inside = new Set([
      ...clan.members.map((m) => m.lobbyKey),
      ...settings.stragglers.map((s) => s.lobbyKey),
    ]);
    const friends = lobby.friends
      .filter((f) => f.state === 'friends' && !inside.has(f.agent))
      .filter((f) => online.some((p) => p.agent === f.agent));
    return html`
      <h2 class="hub-heading">${msg('Invite friends')}</h2>
      ${friends.length === 0
        ? html`<p class="hub-card empty">
            ${msg('No other friend is online at the moment. Add friends under Friends.')}
          </p>`
        : html`<ul>
            ${friends.map(({ agent, nickname }) => {
              const status = sent.find((s) => s.to === agent)?.status;
              const name = this._mask.value(nickname);
              return html`<li class="hub-card row-card">
                <div class="text">
                  <strong>${name}</strong>
                  ${status === 'declined'
                    ? html`<span class="game-card-note">${msg('Not this time')}</span>`
                    : nothing}
                </div>
                ${status === 'waiting' || status === 'joining'
                  ? html`<span class="game-card-note"
                      >${status === 'waiting' ? msg('Invited') : msg('Is joining')}</span
                    >`
                  : html`<button
                      class="hub-outline-button"
                      aria-label=${msg(str`Invite ${name} to the clan`)}
                      @click=${() => this.run(() => this._mossStore.clans.invite(agent))}
                    >
                      ${msg('Invite')}
                    </button>`}
              </li>`;
            })}
          </ul>`}
    `;
  }

  private renderClan(clan: ClanView, state: ClanState) {
    const { clans } = this._mossStore;
    const { info } = clan;
    const role = clans.me()?.role;
    const leading = role === 'leader';
    const open = info?.status === 'open';
    const mayInvite = open && (leading || role === 'officer') && this._lobby.value.status === 'on';
    return html`
      <div class="columns">
        <div>
          <header>
            <div class="text">
              <h2 class="hub-heading">
                ${info
                  ? html`<span class="tag">[${this._mask.value(info.tag)}]</span>
                      ${this._mask.value(info.name)}`
                  : msg('The clan is still arriving on this computer')}
              </h2>
              ${info?.about
                ? html`<span class="about">${this._mask.value(info.about)}</span>`
                : nothing}
            </div>
            ${leading && open
              ? html`<button class="hub-outline-button" @click=${() => this._editDialog.show()}>
                  ${msg('Edit')}
                </button>`
              : nothing}
            <button class="hub-outline-button" @click=${() => this._leaveDialog.show()}>
              ${leading ? msg('Disband clan') : msg('Leave clan')}
            </button>
          </header>
          ${info?.status === 'moved'
            ? html`<p class="hub-card notice" role="status">
                ${msg(
                  'The leader moved the clan to a new private network. If you are still a member, you come along once you and the leader are online at the same time.',
                )}
              </p>`
            : nothing}
          ${state.busy
            ? html`<p class="hub-card notice" role="status">
                <sl-spinner></sl-spinner>${msg('The clan is moving to its new network')}
              </p>`
            : nothing}
          <clan-chat class="hub-card"></clan-chat>
        </div>
        <aside>
          ${this._lobby.value.status === 'on'
            ? nothing
            : html`<lobby-join class="join"></lobby-join>`}
          <h2 class="hub-heading">${msg('Members')}</h2>
          <clan-members></clan-members>
          ${mayInvite ? this.renderFriends(clan, state) : nothing}
          <label class="show-tag">
            <input
              type="checkbox"
              .checked=${state.settings.showTag}
              @change=${(e: Event) => clans.setShowTag((e.target as HTMLInputElement).checked)}
            />
            <span
              >${msg('Show the clan tag to everybody')}
              <span class="game-card-note"
                >${msg('In front of your nickname in the lobby and in matches')}</span
              ></span
            >
          </label>
          ${this.renderPrivacy()}
        </aside>
      </div>
      <moss-dialog id="edit" width="480px" contentPadding="32px 40px">
        <span slot="header">${msg('Edit clan')}</span>
        <clan-form
          slot="content"
          class="in-dialog"
          .value=${info}
          action=${msg('Save')}
          @clan-form-submit=${({ detail }: CustomEvent<ClanFormValue>) => {
            this._editDialog.hide();
            void this.run(() => clans.setInfo(detail.name, detail.tag, detail.about));
          }}
        ></clan-form>
      </moss-dialog>
      <moss-dialog id="leave" width="480px" contentPadding="32px 40px">
        <span slot="header">${leading ? msg('Disband clan') : msg('Leave clan')}</span>
        <div slot="content">
          <p>
            ${leading
              ? msg('The clan ends for all members. This cannot be undone.')
              : msg('To come back, you need a new invitation.')}
          </p>
          <button
            class="moss-button"
            @click=${() => {
              this._leaveDialog.hide();
              void this.run(() => (leading ? clans.disband() : clans.leave()));
            }}
          >
            ${leading ? msg('Disband') : msg('Leave')}
          </button>
        </div>
      </moss-dialog>
    `;
  }

  render() {
    const state = this._clans.value;
    if (state.settings.mine) {
      return state.clan ? this.renderClan(state.clan, state) : html`<sl-spinner></sl-spinner>`;
    }
    return this._lobby.value.status === 'on'
      ? this.renderWithout(state)
      : html`<lobby-join></lobby-join>${this.renderPrivacy()}`;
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
      }
      header {
        display: flex;
        align-items: center;
        gap: 10px;
      }
      .box {
        padding: 20px;
      }
      .box .hub-heading {
        margin-bottom: 16px;
      }
      .tag {
        color: var(--moss-color-accent);
      }
      .about {
        font-size: 14px;
        color: var(--moss-color-text-muted);
      }
      ul {
        list-style: none;
        margin: 12px 0 0;
        padding: 0;
      }
      .row-card {
        display: flex;
        align-items: center;
        gap: 10px;
        min-height: 56px;
        padding: 8px 14px;
        margin-bottom: 8px;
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
      .empty,
      .notice {
        margin: 12px 0 0;
        padding: 20px;
        font-size: 13px;
        line-height: 1.5;
        color: var(--moss-color-text-muted);
      }
      .notice {
        display: flex;
        gap: 10px;
        padding: 14px;
      }
      clan-chat {
        box-sizing: border-box;
        height: max(320px, calc(100vh - 200px));
        margin-top: 16px;
      }
      clan-members {
        display: block;
        margin-bottom: 20px;
      }
      .join {
        margin-bottom: 20px;
      }
      .show-tag {
        display: flex;
        align-items: flex-start;
        gap: 10px;
        margin: 20px 4px 0;
        font-size: 14px;
        cursor: pointer;
      }
      .show-tag .game-card-note {
        display: block;
      }
      .privacy {
        margin: 16px 4px 0;
      }
      .privacy p {
        display: flex;
        gap: 8px;
        margin: 0 0 8px;
        line-height: 1.4;
      }
      .privacy sl-icon {
        flex: 0 0 auto;
        font-size: 18px;
      }
      .in-dialog {
        display: block;
        width: 380px;
      }
      moss-dialog p {
        margin: 0 0 20px;
        font-size: 14px;
      }
    `,
  ];
}
