import { consume } from '@lit/context';
import { localized, msg } from '@lit/localize';
import { StoreSubscriber } from '@holochain-open-dev/stores';
import { notifyError, wrapPathInSvg } from '@holochain-open-dev/elements';
import { encodeHashToBase64, type AgentPubKey } from '@holochain/client';
import { mdiAccountHeartOutline, mdiAccountPlusOutline } from '@mdi/js';
import { css, html, LitElement } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';

import '@shoelace-style/shoelace/dist/components/icon/icon.js';

import { mossStoreContext } from '../../context.js';
import { groupStoreContext } from '../../groups/context.js';
import type { GroupStore } from '../../groups/group-store.js';
import type { MossStore } from '../../moss-store.js';
import { hubStyles, mossStyles } from '../../shared-styles.js';

/** Asks a member of this party to be friends. */
@localized()
@customElement('party-friend-button')
export class PartyFriendButton extends LitElement {
  @consume({ context: mossStoreContext, subscribe: true })
  private _mossStore!: MossStore;

  @consume({ context: groupStoreContext, subscribe: true })
  private _groupStore!: GroupStore;

  @property({ attribute: false })
  agent!: AgentPubKey;

  /** The member whom I asked just now. */
  @state()
  private _asked: string | undefined;

  private _lobby = new StoreSubscriber(
    this,
    () => this._mossStore.lobby.state,
    () => [this._mossStore],
  );

  private async ask(member: string) {
    this._asked = member;
    try {
      await this._mossStore.lobby.askPartyMember(this._groupStore.groupDnaHash, member);
    } catch (e) {
      this._asked = undefined;
      console.error('[lobby]', e);
      notifyError(msg('That did not work. Try again in a moment.'));
    }
  }

  render() {
    const { settings, status } = this._lobby.value;
    const member = encodeHashToBase64(this.agent);
    const friend = settings.friends.find((f) => f.partyKey === member);
    if (friend?.state === 'friends') {
      return html`<span class="game-card-note">
        <sl-icon .src=${wrapPathInSvg(mdiAccountHeartOutline)}></sl-icon> ${msg('Friend')}
      </span>`;
    }
    if (this._asked === member) {
      return html`<span class="game-card-note">${msg('Friend request sent')}</span>`;
    }
    const online = status === 'on';
    return html`
      <button class="hub-outline-button" ?disabled=${!online} @click=${() => this.ask(member)}>
        <sl-icon .src=${wrapPathInSvg(mdiAccountPlusOutline)}></sl-icon>${msg('Add friend')}
      </button>
      <span class="game-card-note"
        >${online
          ? msg('They will also recognize you in the lobby.')
          : msg('To add friends, first go online under Find players.')}</span
      >
    `;
  }

  static styles = [
    mossStyles,
    hubStyles,
    css`
      :host {
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 6px;
        text-align: center;
      }
      button[disabled] {
        opacity: 0.5;
        cursor: default;
      }
    `,
  ];
}
