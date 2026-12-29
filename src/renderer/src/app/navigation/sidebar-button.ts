import { css, html, LitElement } from 'lit';
import { customElement, property, query } from 'lit/decorators.js';

import '@shoelace-style/shoelace/dist/components/tooltip/tooltip.js';
import '@shoelace-style/shoelace/dist/components/icon/icon.js';
import SlTooltip from '@shoelace-style/shoelace/dist/components/tooltip/tooltip.js';
import { mossStyles } from '../../shared-styles.js';

@customElement('sidebar-button')
export class SidebarButton extends LitElement {
  @property()
  logoSrc!: string;

  @property()
  slIcon: boolean = false;

  @property()
  tooltipText!: string;

  @property()
  notificationCount: number | undefined = 23;

  @property()
  notificationUrgency: 'low' | 'medium' | 'high' | undefined;

  @property()
  placement:
    | 'top'
    | 'top-start'
    | 'top-end'
    | 'right'
    | 'right-start'
    | 'right-end'
    | 'bottom'
    | 'bottom-start'
    | 'bottom-end'
    | 'left'
    | 'left-start'
    | 'left-end' = 'right';

  @property()
  selected = false;

  @property()
  indicated = false;

  @query('#tooltip')
  _tooltip!: SlTooltip;

  private handleClick(_e: any) {
    this._tooltip.hide();
  }

  render() {
    return html` <sl-tooltip
      hoist
      id="tooltip"
      placement="${this.placement}"
      .content=${this.tooltipText}
    >
      <button class="icon-container ${this.selected ? 'selected' : ''}" @click=${this.handleClick}>
        <div class="column center-content">
          <div
            class="row center-content notification-dot
            ${this.notificationUrgency === 'high' ||
            (this.notificationUrgency === 'medium' && this.notificationCount)
              ? 'urgent'
              : ''}
            ${(this.notificationUrgency === 'high' || this.notificationUrgency === 'medium') &&
            this.notificationCount &&
            this.notificationCount > 9
              ? 'padded'
              : ''}
          "
            style="${!this.notificationUrgency || this.notificationUrgency === 'low'
              ? 'display: none'
              : ''}"
          >
            ${this.notificationCount &&
            (this.notificationUrgency === 'high' || this.notificationUrgency === 'medium')
              ? this.notificationCount
              : undefined}
          </div>
          ${this.slIcon
            ? html` <div
                class="icon column center-content"
                style="background: var(--moss-color-surface);"
              >
                <sl-icon
                  .src=${this.logoSrc}
                  alt=${this.tooltipText}
                  style="height: 30px; width: 30px;"
                ></sl-icon>
              </div>`
            : html` <img class="icon" src=${this.logoSrc} alt=${this.tooltipText} /> `}
          ${this.selected ? html`<div class="indicator"></div>` : html``}
        </div>
      </button>
    </sl-tooltip>`;
  }

  static get styles() {
    return [
      mossStyles,
      css`
        :host {
          display: flex;
        }
        .icon {
          width: var(--size, 48px);
          height: var(--size, 48px);
          border-radius: 24px;
          object-fit: cover;
          transition: border-radius 0.15s ease;
        }

        /* The bar at the edge of the window, next to the open party. */
        .indicator {
          position: absolute;
          left: -16px;
          top: 50%;
          transform: translateY(-50%);
          width: 4px;
          height: 28px;
          border-radius: 0 4px 4px 0;
          background: var(--moss-color-accent);
        }

        .icon-container {
          all: unset;
          position: relative;
          align-items: center;
          justify-content: center;
          border-radius: 28px;
          border: 4px solid transparent;
          cursor: pointer;
        }
        .icon-container:hover .icon,
        .selected .icon {
          border-radius: 16px;
        }
        .icon-container.selected .icon {
          box-shadow:
            0 0 0 2px var(--moss-color-app-bg),
            0 0 0 4px var(--moss-color-accent);
        }
        .icon-container:focus-visible {
          border-color: var(--moss-color-accent);
        }

        .notification-dot {
          position: absolute;
          top: -4px;
          right: -8px;
          font-weight: bold;
          background: var(--moss-color-accent);
          border-radius: 10px;
          height: 10px;
          min-width: 10px;
          z-index: 1;
        }

        .urgent {
          height: 16px;
          min-width: 18px;
          border-radius: 4px;
          color: white; /* color-check-ignore: on the app frame, which is dark in both schemes */
          font-size: 12px;
        }

        .padded {
          padding: 0 4px;
        }
      `,
    ];
  }
}
