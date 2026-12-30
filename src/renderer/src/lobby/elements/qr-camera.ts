import { localized, msg } from '@lit/localize';
import { css, html, LitElement } from 'lit';
import { customElement, query, state } from 'lit/decorators.js';

import { mossStyles } from '../../shared-styles.js';
import { readQrCode } from '../qr-reader.js';

const LOOK_EVERY_MS = 200;

/**
 * Shows the camera and looks for a QR code in it.
 *
 * The camera is on exactly as long as this element is on the page.
 *
 * @fires qr-code - with the text of every code that it sees
 */
@localized()
@customElement('qr-camera')
export class QrCamera extends LitElement {
  @query('video')
  private _video!: HTMLVideoElement;

  @state()
  private _failed = false;

  private _stream: MediaStream | undefined;
  private _timer: ReturnType<typeof setInterval> | undefined;

  async firstUpdated() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true });
      this._stream = stream;
      if (!this.isConnected) return this.stop();
      this._video.srcObject = stream;
      await this._video.play();
      this._timer = setInterval(() => this.look(), LOOK_EVERY_MS);
      if (!this.isConnected) this.stop();
    } catch (e) {
      this.stop();
      if (!this.isConnected) return;
      console.error('[lobby] The camera did not start', e);
      this._failed = true;
    }
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    this.stop();
  }

  private stop() {
    clearInterval(this._timer);
    this._stream?.getTracks().forEach((track) => track.stop());
    this._stream = undefined;
  }

  private look() {
    const { videoWidth, videoHeight } = this._video;
    const text = readQrCode(this._video, videoWidth, videoHeight);
    if (text) this.dispatchEvent(new CustomEvent<string>('qr-code', { detail: text }));
  }

  render() {
    return this._failed
      ? html`<p role="alert">${msg('No camera could be used.')}</p>`
      : html`<video muted playsinline></video>`;
  }

  static styles = [
    mossStyles,
    css`
      :host {
        display: block;
      }
      video {
        display: block;
        width: 100%;
        aspect-ratio: 4 / 3;
        object-fit: cover;
        border-radius: 12px;
        background: var(--moss-color-app-bg);
      }
      p {
        margin: 0;
        font-size: 13px;
        color: var(--moss-color-danger);
      }
    `,
  ];
}
