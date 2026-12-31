import { consume } from '@lit/context';
import { css, html, LitElement, nothing } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { localized, msg, str } from '@lit/localize';
import { StoreSubscriber } from '@holochain-open-dev/stores';

import '@shoelace-style/shoelace/dist/components/switch/switch.js';

import { mossStoreContext } from '../../context.js';
import type { MossStore } from '../../moss-store.js';
import { hubStyles, mossStyles } from '../../shared-styles.js';
import {
  isPluggedIn,
  listAudioDevices,
  type AudioDevice,
  type AudioDevices,
} from '../audio-devices.js';
import { MicTest, type MicTestPhase } from '../mic-test.js';

/** A normal voice has an RMS level of about a tenth, which should fill half of the meter. */
const FULL_METER_LEVEL = 0.2;

/** Which microphone and speaker voice uses, and a way to try them alone. */
@localized()
@customElement('voice-device-settings')
export class VoiceDeviceSettings extends LitElement {
  @consume({ context: mossStoreContext, subscribe: true })
  private _mossStore!: MossStore;

  private _voice = new StoreSubscriber(
    this,
    () => this._mossStore.voice.state,
    () => [this._mossStore],
  );

  @state()
  private _devices: AudioDevices | undefined;

  @state()
  private _phase: MicTestPhase | undefined;

  @state()
  private _level = 0;

  @state()
  private _heardNothing = false;

  @state()
  private _error: string | undefined;

  private _test: MicTest | undefined;

  private _loadDevices = async () => {
    try {
      this._devices = await listAudioDevices();
    } catch (e) {
      console.warn('[voice] Listing the audio devices failed', e);
    }
  };

  connectedCallback() {
    super.connectedCallback();
    navigator.mediaDevices.addEventListener('devicechange', this._loadDevices);
    void this._loadDevices();
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    navigator.mediaDevices.removeEventListener('devicechange', this._loadDevices);
    this._test?.stop();
  }

  private async runTest() {
    let loudest = 0;
    this._error = undefined;
    this._heardNothing = false;
    this._level = 0;
    this._phase = 'recording';
    this._test = new MicTest(this._voice.value.settings, (phase, level) => {
      loudest = Math.max(loudest, level);
      this._phase = phase;
      this._level = level;
      this._heardNothing = phase === 'playing' && loudest < 0.001;
    });
    try {
      await this._test.run();
    } catch (e) {
      this._error = e instanceof Error ? e.message : String(e);
    } finally {
      this._test = undefined;
      this._phase = undefined;
    }
    // The names of the devices are known only once a microphone was allowed.
    void this._loadDevices();
  }

  private renderChoice(
    label: string,
    devices: AudioDevice[],
    chosen: AudioDevice | undefined,
    choose: (device: AudioDevice | undefined) => void,
  ) {
    const missing = this._devices && chosen && !isPluggedIn(chosen, devices) ? chosen : undefined;
    return html`
      <label class="choice">
        <span class="name">${label}</span>
        <select
          ?disabled=${this._phase !== undefined}
          @change=${(e: Event) => {
            const id = (e.target as HTMLSelectElement).value;
            choose(devices.find((device) => device.id === id));
          }}
        >
          <option value="" ?selected=${!chosen}>${msg('System default')}</option>
          ${devices.map(
            ({ id, label: name }) =>
              html`<option value=${id} ?selected=${id === chosen?.id}>
                ${name || msg('Unnamed device')}
              </option>`,
          )}
          ${missing
            ? html`<option value=${missing.id} selected disabled>${missing.label}</option>`
            : nothing}
        </select>
      </label>
      ${missing
        ? html`<p class="game-card-note">
            ${msg(
              str`${missing.label} is not connected, so the system default is used until it is back.`,
            )}
          </p>`
        : nothing}
    `;
  }

  private renderTest() {
    const label =
      this._phase === 'recording'
        ? msg('Say something...')
        : this._phase === 'playing'
          ? msg('Playing it back...')
          : msg('Test microphone and speaker');
    const percent = Math.min(100, Math.round((this._level / FULL_METER_LEVEL) * 100));
    return html`
      <div class="row items-center test">
        <button
          class="hub-outline-button"
          ?disabled=${this._phase !== undefined}
          @click=${() => this.runTest()}
        >
          ${label}
        </button>
        <div
          class="meter"
          role="meter"
          aria-label=${msg('Microphone level')}
          aria-valuenow=${percent}
        >
          <div class="level" style="width: ${percent}%"></div>
        </div>
      </div>
      <p class="game-card-note" role="status">
        ${this._error
          ? html`<span class="error"
              >${msg('The microphone could not be turned on.')} ${this._error}</span
            >`
          : this._heardNothing
            ? html`<span class="error"
                >${msg(
                  'Nothing was heard. Choose another microphone, or check that it is not muted.',
                )}</span
              >`
            : msg('Records four seconds and plays them back. Nobody else hears the recording.')}
      </p>
    `;
  }

  render() {
    const settings = this._voice.value?.settings;
    if (!settings) return html``;
    const store = this._mossStore.voice;
    return html`
      ${this.renderChoice(
        msg('Microphone'),
        this._devices?.microphones ?? [],
        settings.microphone,
        (device) => store.chooseMicrophone(device),
      )}
      ${this.renderChoice(
        msg('Speaker or headphones'),
        this._devices?.speakers ?? [],
        settings.speaker,
        (device) => store.chooseSpeaker(device),
      )}
      <sl-switch
        .checked=${settings.noiseRemoval}
        ?disabled=${this._phase !== undefined}
        @sl-change=${(e: Event) => store.setNoiseRemoval((e.target as HTMLInputElement).checked)}
        >${msg('Remove background noise')}</sl-switch
      >
      <p class="game-card-note">
        ${msg(
          'Filters out typing, fans and other noise around you, on your own computer. Switch it off to share music or other sounds.',
        )}
      </p>
      ${this.renderTest()}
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

      .choice {
        display: flex;
        flex-direction: column;
        gap: 6px;
        margin-bottom: 16px;
        font-size: 14px;
      }

      .name {
        font-weight: 600;
      }

      select {
        max-width: 420px;
        padding: 8px 10px;
        border: 1px solid var(--moss-color-border);
        border-radius: 8px;
        background: var(--moss-color-surface);
        color: var(--moss-color-text);
        font: inherit;
      }

      p {
        margin: 6px 0 16px;
      }

      .game-card-note {
        white-space: normal;
      }

      .test {
        gap: 12px;
        margin-top: 24px;
      }

      .test button:disabled {
        opacity: 0.6;
        cursor: default;
      }

      .meter {
        flex: 1;
        max-width: 220px;
        height: 8px;
        border-radius: 4px;
        overflow: hidden;
        background: var(--moss-color-surface-hover);
      }

      .level {
        height: 100%;
        background: var(--moss-color-success);
        transition: width 50ms linear;
      }

      .error {
        color: var(--moss-color-danger);
      }
    `,
  ];
}
