import { css, html, LitElement, nothing } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { localized, msg } from '@lit/localize';

import '@shoelace-style/shoelace/dist/components/button/button.js';

import type { HideAddressInfo } from '../../electron-api.js';
import { mossStyles } from '../../shared-styles.js';
import { serviceStyles } from './service-styles.js';
import { renderServicePage } from './service-page.js';

/** Tells the Services dialog the saved choice, so its list shows the switch. */
export const HIDE_ADDRESS_CHANGED = 'hide-address-changed';

/** The page of the Services dialog that keeps my IP address from other players. */
@localized()
@customElement('moss-hide-address-service')
export class MossHideAddressService extends LitElement {
  @state() private info: HideAddressInfo | undefined;
  @state() private error: string | undefined;

  connectedCallback(): void {
    super.connectedCallback();
    void this.run(async () => {});
  }

  private async run(change: () => Promise<void>): Promise<void> {
    try {
      await change();
      this.info = await window.electronAPI.getHideAddress();
      this.error = undefined;
      this.dispatchEvent(
        new CustomEvent<boolean>(HIDE_ADDRESS_CHANGED, {
          detail: this.info.saved,
          bubbles: true,
          composed: true,
        }),
      );
    } catch (e) {
      this.error = (e as Error).message;
    }
  }

  private renderLobbyNotice(info: HideAddressInfo) {
    if (!info.saved && !info.lobbyRunning) return nothing;
    if (!info.lobbyCovered) {
      return html`<p class="service-note">
        ${msg(
          'This does not cover the lobby and your parties yet. While you are online there, other players can still find out your IP address.',
        )}
      </p>`;
    }
    if (info.saved === info.lobbyRunning) {
      return html`<p class="service-note">
        ${msg('There is no voice in matches with players from the lobby while this is on.')}
      </p>`;
    }
    return html`<div class="row service-row" style="align-items: center; margin-top: 12px;">
      <span style="flex: 1;"
        >${msg('For the lobby and your parties this changes when Game Hub relaunches.')}</span
      >
      <sl-button size="small" variant="primary" @click=${() => window.electronAPI.relaunchMoss()}>
        ${msg('Relaunch now')}
      </sl-button>
    </div>`;
  }

  render() {
    return renderServicePage({
      title: msg('Hide my IP address'),
      switch: {
        checked: this.info?.saved ?? true,
        disabled: !this.info,
        onChange: (checked) => void this.run(() => window.electronAPI.setHideAddress(checked)),
      },
      note: msg(
        'Game Hub connects you to other players through its relay, so that they cannot see your IP address. The relay itself can. Matches can react a little slower.',
      ),
      notices: html`${this.info ? this.renderLobbyNotice(this.info) : nothing}
      ${this.error ? html`<div class="service-error">${this.error}</div>` : ''}`,
      access: html`<p class="service-empty">${msg('Games cannot switch this off.')}</p>`,
    });
  }

  static styles = [
    mossStyles,
    serviceStyles,
    css`
      :host {
        display: flex;
      }
    `,
  ];
}
