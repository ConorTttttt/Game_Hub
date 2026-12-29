import { consume } from '@lit/context';
import { css, html, LitElement } from 'lit';
import { customElement } from 'lit/decorators.js';
import { localized, msg } from '@lit/localize';
import { StoreSubscriber } from '@holochain-open-dev/stores';
import { wrapPathInSvg } from '@holochain-open-dev/elements';
import {
  mdiHeadphones,
  mdiHeadphonesOff,
  mdiMicrophone,
  mdiMicrophoneOff,
  mdiPhoneHangup,
} from '@mdi/js';

import '@shoelace-style/shoelace/dist/components/icon/icon.js';
import '@shoelace-style/shoelace/dist/components/tooltip/tooltip.js';

import { mossStoreContext } from '../../context.js';
import type { MossStore } from '../../moss-store.js';
import { mossStyles } from '../../shared-styles.js';

/**
 * Controls my microphone and what I hear while I am in voice. They are shown
 * in every view, so that an open microphone is never out of sight.
 */
@localized()
@customElement('voice-controls')
export class VoiceControls extends LitElement {
  @consume({ context: mossStoreContext, subscribe: true })
  private _mossStore!: MossStore;

  private _voice = new StoreSubscriber(
    this,
    () => this._mossStore.voice.state,
    () => [this._mossStore],
  );

  private renderButton(label: string, icon: string, onClick: () => void, classes = '') {
    return html`
      <sl-tooltip .content=${label} placement="right" hoist>
        <button class="control ${classes}" aria-label=${label} @click=${onClick}>
          <sl-icon .src=${wrapPathInSvg(icon)}></sl-icon>
        </button>
      </sl-tooltip>
    `;
  }

  render() {
    const voice = this._voice.value;
    if (!voice?.joinedGroup) return html``;
    const store = this._mossStore.voice;
    return html`
      <div class="column items-center controls" role="group" aria-label=${msg('Voice')}>
        ${this.renderButton(
          voice.micOn ? msg('Turn microphone off') : msg('Turn microphone on'),
          voice.micOn ? mdiMicrophone : mdiMicrophoneOff,
          () => void store.toggleMic(),
          `${voice.micOn ? '' : 'off'} ${voice.talking ? 'talking' : ''}`,
        )}
        ${this.renderButton(
          voice.deafened ? msg('Hear the others') : msg('Mute the others'),
          voice.deafened ? mdiHeadphonesOff : mdiHeadphones,
          () => store.toggleDeafened(),
          voice.deafened ? 'off' : '',
        )}
        ${this.renderButton(msg('Leave voice'), mdiPhoneHangup, () => store.leave(), 'leave')}
      </div>
    `;
  }

  static styles = [
    mossStyles,
    css`
      .controls {
        gap: 4px;
        margin-bottom: 10px;
      }

      .control {
        all: unset;
        display: flex;
        align-items: center;
        justify-content: center;
        height: 34px;
        width: 34px;
        border-radius: 10px;
        font-size: 20px;
        cursor: pointer;
        color: white; /* color-check-ignore: on the app frame, which is dark in both schemes */
        border: 2px solid transparent;
      }

      .control:hover {
        background: color-mix(in srgb, var(--moss-color-accent) 20%, transparent);
      }

      .control:focus-visible {
        border-color: var(--moss-color-accent);
      }

      .off {
        opacity: 0.6;
      }

      .talking {
        border-color: var(--moss-color-success);
      }

      .leave {
        color: var(--moss-color-danger);
      }
    `,
  ];
}
