import { consume } from '@lit/context';
import { localized, msg, str } from '@lit/localize';
import { StoreSubscriber } from '@holochain-open-dev/stores';
import { css, html, LitElement, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';

import { mossStoreContext } from '../../context.js';
import { OPEN_PARTY_EVENT } from '../../lobby/create-lobby-store.js';
import type { MossStore } from '../../moss-store.js';
import { hubStyles, mossStyles } from '../../shared-styles.js';
import { modeTitle } from './mode-labels.js';

/** Goes with a match from the list of open matches: who is in it, and the way out. */
@localized()
@customElement('open-match-bar')
export class OpenMatchBar extends LitElement {
  @consume({ context: mossStoreContext, subscribe: true })
  private _mossStore!: MossStore;

  /** Whether a party is on screen, and not the pages of Game Hub. */
  @property({ type: Boolean })
  inParty = false;

  private _state = new StoreSubscriber(
    this,
    () => this._mossStore.openMatches.state,
    () => [this._mossStore],
  );

  private _mask = new StoreSubscriber(
    this,
    () => this._mossStore.safety.mask,
    () => [this._mossStore],
  );

  /** The match that I am about to leave. */
  @state()
  private _leaving: string | undefined;

  render() {
    const { playing } = this._state.value;
    if (!playing) return nothing;
    const { id, mode, party, names, seat } = playing;
    const others = names
      .filter((_, i) => i !== seat)
      .map((name) => this._mask.value(name))
      .join(', ');
    if (this._leaving === id) {
      return html`<div class="bar">
        <strong>${msg('Leave the match? The others go on without you.')}</strong>
        <button class="moss-button-play" @click=${() => (this._leaving = undefined)}>
          ${msg('Keep playing')}
        </button>
        <button class="hub-outline-button" @click=${() => void this._mossStore.openMatches.leave()}>
          ${msg('Leave anyway')}
        </button>
      </div>`;
    }
    return html`<div class="bar">
      <strong role="status">${msg(str`${modeTitle(mode)} with ${others}`)}</strong>
      ${this.inParty
        ? nothing
        : html`<button
            class="moss-button-play"
            @click=${() =>
              window.dispatchEvent(new CustomEvent(OPEN_PARTY_EVENT, { detail: party }))}
          >
            ${msg('Back to the match')}
          </button>`}
      <button class="hub-outline-button" @click=${() => (this._leaving = id)}>
        ${msg('Leave')}
      </button>
    </div>`;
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
