import { localized, msg } from '@lit/localize';
import { html, LitElement, nothing } from 'lit';
import { customElement, state } from 'lit/decorators.js';

/** Tells whoever is about to enter the lobby that it shows their IP address, if it does. */
@localized()
@customElement('lobby-address-note')
export class LobbyAddressNote extends LitElement {
  @state()
  private _hidden = false;

  connectedCallback() {
    super.connectedCallback();
    window.electronAPI
      .getHideAddress()
      .then(({ saved, lobbyRunning }) => (this._hidden = saved && lobbyRunning))
      .catch((e) => console.warn('[lobby]', e));
  }

  render() {
    if (this._hidden) return nothing;
    return html`${msg('They can also find out your IP address while you are online there.')}`;
  }
}
