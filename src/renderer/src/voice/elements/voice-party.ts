import { consume } from '@lit/context';
import { css, html, LitElement } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { localized, msg, str } from '@lit/localize';
import { StoreSubscriber } from '@holochain-open-dev/stores';
import { notifyError, wrapPathInSvg } from '@holochain-open-dev/elements';
import { decodeHashFromBase64, encodeHashToBase64, type AgentPubKeyB64 } from '@holochain/client';
import { mdiHeadset } from '@mdi/js';

import '@shoelace-style/shoelace/dist/components/icon/icon.js';
import '@shoelace-style/shoelace/dist/components/tooltip/tooltip.js';

import { AddressWouldShow } from '../voice-store.js';
import { mossStoreContext } from '../../context.js';
import { groupStoreContext } from '../../groups/context.js';
import type { GroupStore } from '../../groups/group-store.js';
import type { MossStore } from '../../moss-store.js';
import { hubStyles, mossStyles } from '../../shared-styles.js';
import '../../self/profile/profile-detail.js';
import { MAX_IN_VOICE } from '../voice-room.js';

/** The keys offered for push-to-talk. Games and chats seldom need them. */
const PUSH_TO_TALK_KEYS: ReadonlyArray<{ code: string; label: () => string }> = [
  { code: 'Backquote', label: () => '` ~' },
  { code: 'ControlRight', label: () => msg('Right Ctrl') },
  { code: 'F8', label: () => 'F8' },
  { code: 'KeyV', label: () => 'V' },
];

/** Who of the group is in voice, and the way to join them. */
@localized()
@customElement('voice-party')
export class VoiceParty extends LitElement {
  @consume({ context: mossStoreContext, subscribe: true })
  private _mossStore!: MossStore;

  @consume({ context: groupStoreContext, subscribe: true })
  private _groupStore!: GroupStore;

  @property({ type: Boolean })
  collapsed = false;

  @state()
  private _joining = false;

  /** Voice would show my IP address here, and I have not said yet whether I want that. */
  @state()
  private _asksAddress = false;

  private _voice = new StoreSubscriber(
    this,
    () => this._mossStore.voice.state,
    () => [this._mossStore],
  );

  private async join(showAddress = false) {
    this._joining = true;
    this._asksAddress = false;
    try {
      await this._mossStore.voice.join(this._groupStore.groupDnaHash, { showAddress });
    } catch (e) {
      if (e instanceof AddressWouldShow) {
        this._asksAddress = true;
        if (!this.collapsed) return;
      }
      console.error('Failed to join voice:', e);
      notifyError(
        e instanceof AddressWouldShow
          ? msg(
              'Voice would show the others in this party your IP address. Widen the sidebar to decide.',
            )
          : msg('Failed to join voice.'),
      );
    } finally {
      this._joining = false;
    }
  }

  private renderMember(agent: AgentPubKeyB64, talking: boolean, connected: boolean, isMe = false) {
    return html`
      <sl-tooltip .content=${msg('Connecting...')} placement="right" hoist ?disabled=${connected}>
        <div class="member ${talking ? 'talking' : ''} ${connected ? '' : 'connecting'}">
          <profile-detail-moss no-additional-fields .agentPubKey=${decodeHashFromBase64(agent)}>
            ${isMe ? html`<div slot="action">&nbsp;(${msg('me')})</div>` : ''}
          </profile-detail-moss>
        </div>
      </sl-tooltip>
    `;
  }

  private renderSettings() {
    const { settings, micError } = this._voice.value;
    const store = this._mossStore.voice;
    return html`
      ${micError
        ? html`<div class="hint error" role="alert">
            ${msg('The microphone could not be turned on.')} ${micError}
          </div>`
        : ''}
      <label class="setting row items-center">
        <input
          type="checkbox"
          .checked=${settings.micMode === 'push-to-talk'}
          @change=${(e: Event) =>
            store.changeSettings({
              micMode: (e.target as HTMLInputElement).checked ? 'push-to-talk' : 'open',
            })}
        />
        ${msg('Push to talk')}
      </label>
      ${settings.micMode === 'push-to-talk'
        ? html`
            <label class="setting row items-center">
              ${msg('Key')}
              <select
                @change=${(e: Event) =>
                  store.changeSettings({ pushToTalkKey: (e.target as HTMLSelectElement).value })}
              >
                ${PUSH_TO_TALK_KEYS.map(
                  ({ code, label }) =>
                    html`<option value=${code} ?selected=${code === settings.pushToTalkKey}>
                      ${label()}
                    </option>`,
                )}
              </select>
            </label>
            <div class="hint">${msg('Turn the microphone on, then hold the key to talk.')}</div>
          `
        : ''}
    `;
  }

  private renderAddressQuestion() {
    return html`
      <div class="hint" role="alert">
        ${msg(
          'This party has no relay for voice. If you join, the others in voice can find out your IP address.',
        )}
      </div>
      <div class="row items-center setting">
        <button class="hub-outline-button" @click=${() => this.join(true)}>
          ${msg('Join anyway')}
        </button>
        <button class="hub-outline-button" @click=${() => (this._asksAddress = false)}>
          ${msg('Cancel')}
        </button>
      </div>
    `;
  }

  private renderCollapsed(count: number, joined: boolean, full: boolean) {
    const label = joined
      ? msg('In voice')
      : full
        ? msg(str`Voice is full (${MAX_IN_VOICE} people)`)
        : msg('Join voice');
    return html`
      <sl-tooltip .content=${label} placement="right" hoist>
        <button
          class="collapsed-button ${joined ? 'joined' : ''}"
          aria-label=${label}
          ?disabled=${joined || full || this._joining}
          @click=${() => this.join()}
        >
          <sl-icon .src=${wrapPathInSvg(mdiHeadset)}></sl-icon>
          ${count > 0 ? html`<span>${count}</span>` : ''}
        </button>
      </sl-tooltip>
    `;
  }

  render() {
    const voice = this._voice.value;
    if (!voice) return html``;
    const group = encodeHashToBase64(this._groupStore.groupDnaHash);
    const joined = voice.joinedGroup === group;
    const members = voice.members[group] ?? [];
    const full = voice.full[group] ?? false;
    if (this.collapsed) {
      return this.renderCollapsed(members.length + (joined ? 1 : 0), joined, full);
    }
    return html`
      <div class="hub-section-title">${msg('Voice')}</div>
      ${joined
        ? this.renderMember(
            encodeHashToBase64(this._groupStore.groupClient.myPubKey),
            voice.talking,
            true,
            true,
          )
        : ''}
      ${members.map((m) => this.renderMember(m.agent, m.talking, m.connected || !joined))}
      ${joined
        ? this.renderSettings()
        : this._asksAddress
          ? this.renderAddressQuestion()
          : html`
              <button
                class="hub-outline-button join"
                ?disabled=${full || this._joining}
                @click=${() => this.join()}
              >
                <sl-icon .src=${wrapPathInSvg(mdiHeadset)}></sl-icon>
                ${full ? msg(str`Voice is full (${MAX_IN_VOICE} people)`) : msg('Join voice')}
              </button>
            `}
    `;
  }

  static styles = [
    mossStyles,
    hubStyles,
    css`
      :host {
        display: block;
        color: var(--moss-color-text);
      }

      .member {
        padding: 3px;
        border-radius: 12px;
        border: 2px solid transparent;
        overflow: hidden;
        font-size: 14px;
      }

      .talking {
        border-color: var(--moss-color-success);
      }

      .connecting {
        opacity: 0.5;
      }

      .join {
        justify-content: center;
        width: 100%;
      }
      .join sl-icon {
        font-size: 16px;
        color: var(--moss-color-accent);
      }

      .join:disabled {
        opacity: 0.5;
        cursor: default;
      }

      .setting {
        gap: 6px;
        font-size: 13px;
        padding: 3px 5px;
      }

      .setting select {
        flex: 1;
        min-width: 0;
        background: var(--moss-color-surface-raised);
        color: var(--moss-color-text);
        border: 1px solid color-mix(in srgb, var(--moss-color-text) 20%, transparent);
        border-radius: 6px;
      }

      .hint {
        font-size: 11px;
        opacity: 0.7;
        padding: 0 5px;
      }

      .error {
        color: var(--moss-color-danger);
        opacity: 1;
      }

      .collapsed-button {
        all: unset;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        width: 35px;
        min-height: 35px;
        padding: 4px;
        border-radius: 12px;
        font-size: 20px;
        cursor: pointer;
      }

      .collapsed-button span {
        font-size: 12px;
      }

      .collapsed-button:hover:not(:disabled) {
        background: color-mix(in srgb, var(--moss-color-nav-selected) 52%, transparent);
      }

      .collapsed-button:focus-visible {
        outline: 2px solid var(--moss-color-accent);
      }

      .collapsed-button:disabled {
        cursor: default;
      }

      .joined {
        color: var(--moss-color-success);
      }
    `,
  ];
}
