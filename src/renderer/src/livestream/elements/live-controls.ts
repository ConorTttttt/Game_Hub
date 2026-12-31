import { consume } from '@lit/context';
import { css, html, LitElement } from 'lit';
import { customElement } from 'lit/decorators.js';
import { localized, msg, str } from '@lit/localize';
import { StoreSubscriber } from '@holochain-open-dev/stores';
import { wrapPathInSvg } from '@holochain-open-dev/elements';
import { mdiBroadcastOff } from '@mdi/js';

import '@shoelace-style/shoelace/dist/components/icon/icon.js';
import '@shoelace-style/shoelace/dist/components/tooltip/tooltip.js';

import { mossStoreContext } from '../../context.js';
import type { MossStore } from '../../moss-store.js';
import { mossStyles } from '../../shared-styles.js';

/** Shown in every view while I am live, so that a stream is never out of sight. */
@localized()
@customElement('live-controls')
export class LiveControls extends LitElement {
  @consume({ context: mossStoreContext, subscribe: true })
  private _mossStore!: MossStore;

  private _live = new StoreSubscriber(
    this,
    () => this._mossStore.livestreams.state,
    () => [this._mossStore],
  );

  render() {
    const mine = this._live.value?.mine;
    if (!mine) return html``;
    const label = msg(str`Stop livestream (watching: ${mine.viewers.length})`);
    return html`
      <sl-tooltip .content=${label} placement="right" hoist>
        <button aria-label=${label} @click=${() => this._mossStore.livestreams.stopLive()}>
          <sl-icon .src=${wrapPathInSvg(mdiBroadcastOff)}></sl-icon>
          <span>${msg('LIVE')}</span>
        </button>
      </sl-tooltip>
    `;
  }

  static styles = [
    mossStyles,
    css`
      button {
        all: unset;
        display: flex;
        flex-direction: column;
        align-items: center;
        margin-bottom: 10px;
        padding: 4px 6px;
        border-radius: 10px;
        border: 2px solid var(--moss-color-danger);
        color: var(--moss-color-danger);
        font-size: 20px;
        cursor: pointer;
      }

      button:hover {
        background: color-mix(in srgb, var(--moss-color-danger) 20%, transparent);
      }

      button:focus-visible {
        outline: 2px solid var(--moss-color-accent);
      }

      span {
        font-size: 10px;
        font-weight: 700;
      }
    `,
  ];
}
