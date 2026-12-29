import { consume } from '@lit/context';
import { localized, msg } from '@lit/localize';
import { wrapPathInSvg } from '@holochain-open-dev/elements';
import { mdiMagnify } from '@mdi/js';
import { css, html, LitElement } from 'lit';
import { customElement } from 'lit/decorators.js';

import '@shoelace-style/shoelace/dist/components/icon/icon.js';

import { openViewsContext } from '../layout/context.js';
import type { AppOpenViews } from '../layout/types.js';
import { hubStyles, mossStyles } from '../shared-styles.js';

/** Opens the search over everything that my parties contain. */
@localized()
@customElement('quick-jump')
export class QuickJump extends LitElement {
  @consume({ context: openViewsContext, subscribe: true })
  private _openViews!: AppOpenViews;

  render() {
    return html`
      <button
        class="hub-outline-button hub-quick-jump"
        aria-label=${msg('Search')}
        @click=${() => this._openViews.toggleSearch()}
      >
        <sl-icon .src=${wrapPathInSvg(mdiMagnify)}></sl-icon>
        <span class="label">${msg('Quick Jump...')}</span>
      </button>
    `;
  }

  static styles = [
    mossStyles,
    hubStyles,
    css`
      :host {
        display: flex;
        flex: 0 100 290px;
        min-width: 40px;
        margin: 0 auto;
      }
      .hub-quick-jump {
        flex: 1;
      }
    `,
  ];
}
