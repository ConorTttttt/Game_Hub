import { consume } from '@lit/context';
import { localized, msg, str } from '@lit/localize';
import { StoreSubscriber } from '@holochain-open-dev/stores';
import { notifyError, wrapPathInSvg } from '@holochain-open-dev/elements';
import { mdiAccountCancelOutline, mdiAccountPlusOutline, mdiReplay } from '@mdi/js';
import { css, html, LitElement, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';

import '@shoelace-style/shoelace/dist/components/icon/icon.js';
import '@shoelace-style/shoelace/dist/components/spinner/spinner.js';

import { mossStoreContext } from '../../context.js';
import { OPEN_PARTY_EVENT } from '../../lobby/create-lobby-store.js';
import type { MossStore } from '../../moss-store.js';
import { openSafetyDialog } from '../../safety/open-safety.js';
import { hubStyles, mossStyles } from '../../shared-styles.js';
import type { Pairing } from '../quick-match.js';

/** Goes with a match from Play now: who the opponent is, and what to do after it. */
@localized()
@customElement('quick-match-bar')
export class QuickMatchBar extends LitElement {
  @consume({ context: mossStoreContext, subscribe: true })
  private _mossStore!: MossStore;

  /** Whether a party is on screen, and not the pages of Game Hub. */
  @property({ type: Boolean })
  inParty = false;

  private _quickMatch = new StoreSubscriber(
    this,
    () => this._mossStore.quickMatch.state,
    () => [this._mossStore],
  );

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

  private _mask = new StoreSubscriber(
    this,
    () => this._mossStore.safety.mask,
    () => [this._mossStore],
  );

  /** The round that I am about to leave before its end. */
  @state()
  private _leaving: string | undefined;

  private async run(action: () => Promise<void>) {
    try {
      await action();
    } catch (e) {
      console.error('[quick match]', e);
      notifyError(msg('That did not work. Try again in a moment.'));
    }
  }

  private roundKey({ id, round }: Pairing): string {
    return `${id}/${round}`;
  }

  private leave(pairing: Pairing) {
    const running = pairing.finished < pairing.round && pairing.gone !== 'left';
    if (running && this._leaving !== this.roundKey(pairing)) {
      this._leaving = this.roundKey(pairing);
      return;
    }
    this._leaving = undefined;
    void this.run(() => this._mossStore.quickMatch.leave());
  }

  private headline(pairing: Pairing, name: string): string {
    const over = pairing.finished >= pairing.round;
    if (pairing.gone === 'left') return msg(str`${name} left`);
    if (pairing.gone === 'silent') return msg(str`${name} does not answer at the moment`);
    if (!over) return msg(str`Playing with ${name}`);
    if (pairing.myRound > pairing.round) return msg(str`Waiting for ${name} to agree to a rematch`);
    if (pairing.theirRound > pairing.round) return msg(str`${name} wants a rematch`);
    return msg(str`The match with ${name} is over`);
  }

  private renderFriend({ opponent }: Pairing, name: string) {
    const { settings, status } = this._lobby.value;
    const friend = settings.friends.find((f) => f.agent === opponent.agent);
    if (friend) {
      return html`<span class="game-card-note"
        >${friend.state === 'friends' ? msg('Friend') : msg('Friend request sent')}</span
      >`;
    }
    if (status !== 'on') return nothing;
    return html`<button
      class="hub-outline-button"
      aria-label=${msg(str`Add ${name} as a friend`)}
      @click=${() =>
        this.run(() => this._mossStore.lobby.addFriend(opponent.agent, opponent.nickname))}
    >
      <sl-icon .src=${wrapPathInSvg(mdiAccountPlusOutline)}></sl-icon>${msg('Add friend')}
    </button>`;
  }

  private renderMatch(pairing: Pairing) {
    const { quickMatch } = this._mossStore;
    const { opponent, party } = pairing;
    const name = this._mask.value(opponent.nickname);
    if (this._leaving === this.roundKey(pairing) && pairing.finished < pairing.round) {
      return html`
        <strong
          >${msg(str`The match is not over, and ${name} cannot finish it without you.`)}</strong
        >
        <button class="moss-button-play" @click=${() => (this._leaving = undefined)}>
          ${msg('Keep playing')}
        </button>
        <button class="hub-outline-button" @click=${() => this.leave(pairing)}>
          ${msg('Leave anyway')}
        </button>
      `;
    }
    const canRematch =
      pairing.finished >= pairing.round &&
      pairing.myRound === pairing.round &&
      pairing.gone !== 'left';
    const said = this._lobby.value.online.find((p) => p.agent === opponent.agent)?.text;
    return html`
      <strong role="status">${this.headline(pairing, name)}</strong>
      ${this.inParty || !party
        ? nothing
        : html`<button
            class="moss-button-play"
            @click=${() =>
              window.dispatchEvent(new CustomEvent(OPEN_PARTY_EVENT, { detail: party }))}
          >
            ${msg('Back to the match')}
          </button>`}
      ${canRematch
        ? html`<button
            class="moss-button-play"
            @click=${() => this.run(() => quickMatch.rematch())}
          >
            <sl-icon .src=${wrapPathInSvg(mdiReplay)}></sl-icon>${pairing.theirRound > pairing.round
              ? msg('Accept rematch')
              : msg('Rematch')}
          </button>`
        : nothing}
      ${this.renderFriend(pairing, name)}
      <button
        class="hub-outline-button"
        @click=${() =>
          openSafetyDialog({
            place: 'lobby',
            agent: opponent.agent,
            nickname: opponent.nickname,
            said: said ? [{ text: said }] : [],
          })}
      >
        <sl-icon .src=${wrapPathInSvg(mdiAccountCancelOutline)}></sl-icon>${msg('Block or report')}
      </button>
      <button class="hub-outline-button" @click=${() => this.leave(pairing)}>
        ${msg('Leave')}
      </button>
    `;
  }

  /** The queue has a page of its own, so this is for somebody who is elsewhere. */
  private renderSearch() {
    const { searching, pairing } = this._quickMatch.value;
    if (!searching || !this.inParty) return nothing;
    const title = this._games.value[searching.game]?.toolInfoAndVersions.title ?? '';
    return html`
      <div class="bar">
        <sl-spinner></sl-spinner>
        <strong
          >${pairing
            ? msg(
                str`Found ${this._mask.value(pairing.opponent.nickname)}. Your match is being set up.`,
              )
            : msg(str`Looking for an opponent for ${title}`)}</strong
        >
        <button
          class="hub-outline-button"
          @click=${() => void this._mossStore.quickMatch.cancelSearch()}
        >
          ${msg('Stop looking')}
        </button>
      </div>
    `;
  }

  render() {
    const { pairing } = this._quickMatch.value;
    return pairing && pairing.round > 0
      ? html`<div class="bar">${this.renderMatch(pairing)}</div>`
      : this.renderSearch();
  }

  static styles = [
    mossStyles,
    hubStyles,
    css`
      :host {
        display: block;
        flex: 0 0 auto;
      }
      .bar {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 8px;
        padding: 8px 16px;
        font-size: 14px;
        color: var(--moss-color-text);
        background: var(--moss-color-surface);
        border-bottom: 1px solid var(--moss-color-accent);
      }
      strong {
        flex: 1;
        min-width: 180px;
        overflow-wrap: anywhere;
      }
      .moss-button-play {
        height: 34px;
      }
    `,
  ];
}
