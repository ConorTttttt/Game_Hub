import { consume } from '@lit/context';
import { css, html, LitElement } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { localized, msg, str } from '@lit/localize';
import { StoreSubscriber } from '@holochain-open-dev/stores';
import { notifyError, wrapPathInSvg } from '@holochain-open-dev/elements';
import { decodeHashFromBase64, encodeHashToBase64, type AgentPubKeyB64 } from '@holochain/client';
import {
  mdiHeadset,
  mdiTuneVariant,
  mdiVolumeHigh,
  mdiVolumeMedium,
  mdiVolumeOff,
  mdiWifiAlert,
} from '@mdi/js';

import '@shoelace-style/shoelace/dist/components/icon/icon.js';
import type SlRange from '@shoelace-style/shoelace/dist/components/range/range.js';
import '@shoelace-style/shoelace/dist/components/range/range.js';
import '@shoelace-style/shoelace/dist/components/tooltip/tooltip.js';

import { mossStoreContext } from '../../context.js';
import { groupStoreContext } from '../../groups/context.js';
import type { GroupStore } from '../../groups/group-store.js';
import type { MossStore } from '../../moss-store.js';
import { hubStyles, mossStyles } from '../../shared-styles.js';
import '../../self/profile/profile-detail.js';
import { openVoiceSettings } from '../open-voice-settings.js';
import type { ConnectionProblem } from '../connection-quality.js';
import { MAX_IN_VOICE } from '../voice-room.js';
import { MAX_VOLUME } from '../voice-settings.js';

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

  /** The member whose volume is shown. */
  @state()
  private _volumeOf: AgentPubKeyB64 | undefined;

  private _voice = new StoreSubscriber(
    this,
    () => this._mossStore.voice.state,
    () => [this._mossStore],
  );

  private async join() {
    this._joining = true;
    try {
      await this._mossStore.voice.join(this._groupStore.groupDnaHash);
    } catch (e) {
      console.error('Failed to join voice:', e);
      notifyError(msg('Failed to join voice.'));
    } finally {
      this._joining = false;
    }
  }

  private renderMember(
    agent: AgentPubKeyB64,
    talking: boolean,
    connected: boolean,
    isMe = false,
    problem: ConnectionProblem | undefined = undefined,
  ) {
    const group = encodeHashToBase64(this._groupStore.groupDnaHash);
    const canAdjust = !isMe && this._voice.value.joinedGroup === group;
    return html`
      <sl-tooltip .content=${msg('Connecting...')} placement="right" hoist ?disabled=${connected}>
        <div class="member ${talking ? 'talking' : ''} ${connected ? '' : 'connecting'}">
          <profile-detail-moss no-additional-fields .agentPubKey=${decodeHashFromBase64(agent)}>
            ${isMe ? html`<div slot="action">&nbsp;(${msg('me')})</div>` : ''}
          </profile-detail-moss>
          ${problem ? this.renderProblem(problem) : ''}
          ${isMe && this._voice.value.myConnectionIsWeak
            ? this.renderWarning(
                msg('Your connection is weak: the sound is bad with most of the party.'),
                'weak',
              )
            : ''}
          ${canAdjust ? this.renderVolumeButton(agent) : ''}
        </div>
      </sl-tooltip>
      ${canAdjust && this._volumeOf === agent ? this.renderVolume(agent) : ''}
    `;
  }

  private renderProblem({ level, lossPercent, pingMs }: ConnectionProblem) {
    const label =
      level === 'poor'
        ? msg(str`Poor connection: ${lossPercent}% packet loss, ping ${pingMs} ms`)
        : msg(str`Weak connection: ${lossPercent}% packet loss, ping ${pingMs} ms`);
    return this.renderWarning(label, level);
  }

  private renderWarning(label: string, level: ConnectionProblem['level']) {
    return html`
      <sl-tooltip .content=${label} placement="right" hoist>
        <span class="connection ${level}" role="img" aria-label=${label} tabindex="0">
          <sl-icon .src=${wrapPathInSvg(mdiWifiAlert)}></sl-icon>
        </span>
      </sl-tooltip>
    `;
  }

  private volume(agent: AgentPubKeyB64): number {
    return this._voice.value.settings.volumes[agent] ?? 1;
  }

  private renderVolumeButton(agent: AgentPubKeyB64) {
    const volume = this.volume(agent);
    const open = this._volumeOf === agent;
    const icon = volume === 0 ? mdiVolumeOff : volume < 1 ? mdiVolumeMedium : mdiVolumeHigh;
    return html`
      <sl-tooltip .content=${msg('Volume')} placement="right" hoist>
        <button
          class="icon-button ${volume === 1 ? '' : 'changed'}"
          aria-label=${msg('Volume')}
          aria-expanded=${open}
          @click=${() => (this._volumeOf = open ? undefined : agent)}
        >
          <sl-icon .src=${wrapPathInSvg(icon)}></sl-icon>
        </button>
      </sl-tooltip>
    `;
  }

  private renderVolume(agent: AgentPubKeyB64) {
    const percent = Math.round(this.volume(agent) * 100);
    return html`
      <sl-range
        class="volume"
        label=${msg(str`Volume for you: ${percent}%`)}
        min="0"
        max=${MAX_VOLUME * 100}
        step="10"
        tooltip="none"
        .value=${percent}
        @sl-input=${(e: Event) =>
          this._mossStore.voice.setVolume(agent, (e.target as SlRange).value / 100)}
      ></sl-range>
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
      <button class="settings-link" @click=${() => openVoiceSettings()}>
        <sl-icon .src=${wrapPathInSvg(mdiTuneVariant)}></sl-icon>
        ${msg('Microphone and speaker')}
      </button>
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
      ${members.map((m) =>
        this.renderMember(m.agent, m.talking, m.connected || !joined, false, m.problem),
      )}
      ${joined
        ? this.renderSettings()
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
        display: flex;
        align-items: center;
        padding: 3px;
        border-radius: 12px;
        border: 2px solid transparent;
        overflow: hidden;
        font-size: 14px;
      }

      .member profile-detail-moss {
        flex: 1;
        min-width: 0;
        overflow: hidden;
      }

      .connection {
        display: flex;
        flex-shrink: 0;
        padding: 5px;
        font-size: 18px;
      }

      .connection.weak {
        color: var(--moss-color-warning);
      }

      .connection.poor {
        color: var(--moss-color-danger);
      }

      .icon-button {
        all: unset;
        display: flex;
        flex-shrink: 0;
        padding: 5px;
        border-radius: 8px;
        font-size: 18px;
        cursor: pointer;
        opacity: 0.6;
      }

      .icon-button:hover,
      .icon-button.changed {
        opacity: 1;
      }

      .icon-button.changed {
        color: var(--moss-color-accent);
      }

      .icon-button:focus-visible,
      .settings-link:focus-visible {
        outline: 2px solid var(--moss-color-accent);
      }

      .volume {
        display: block;
        padding: 2px 10px 8px;
      }

      .volume::part(form-control-label) {
        font-size: 12px;
      }

      .settings-link {
        all: unset;
        box-sizing: border-box;
        display: flex;
        align-items: center;
        gap: 6px;
        width: 100%;
        padding: 5px;
        border-radius: 8px;
        font-size: 13px;
        cursor: pointer;
      }

      .settings-link:hover {
        background: var(--moss-color-surface-hover);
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
