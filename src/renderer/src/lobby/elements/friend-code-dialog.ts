import { consume } from '@lit/context';
import { localized, msg, str } from '@lit/localize';
import { get, StoreSubscriber } from '@holochain-open-dev/stores';
import { notify, notifyError, wrapPathInSvg } from '@holochain-open-dev/elements';
import { mdiCamera, mdiContentCopy, mdiDownload, mdiImageOutline } from '@mdi/js';
import { css, html, LitElement } from 'lit';
import { customElement, query, state } from 'lit/decorators.js';

import '@shoelace-style/shoelace/dist/components/icon/icon.js';
import '@shoelace-style/shoelace/dist/components/qr-code/qr-code.js';

import { mossStoreContext } from '../../context.js';
import type { MossStore } from '../../moss-store.js';
import { hubStyles, mossStyles } from '../../shared-styles.js';
import '../../ui/moss-dialog.js';
import type { MossDialog } from '../../ui/moss-dialog.js';
import { friendCode } from '../friend-code.js';
import type { AddedByCode } from '../lobby-store.js';
import { readQrFile } from '../qr-reader.js';
import './qr-camera.js';

const QR_SIZE = 180;
/** Readers need an empty edge around a code. */
const QR_EDGE = 20;

/** My friend code to show or send, and the ways to enter the code of somebody else. */
@localized()
@customElement('friend-code-dialog')
export class FriendCodeDialog extends LitElement {
  @consume({ context: mossStoreContext, subscribe: true })
  private _mossStore!: MossStore;

  private _lobby = new StoreSubscriber(
    this,
    () => this._mossStore.lobby.state,
    () => [this._mossStore],
  );

  @query('moss-dialog')
  private _dialog!: MossDialog;

  @query('#code')
  private _code!: HTMLInputElement;

  @query('#picture')
  private _picture!: HTMLInputElement;

  @state()
  private _scanning = false;

  @state()
  private _problem = '';

  /** While a code is being added, so that the camera does not add it many times. */
  private _adding = false;

  show() {
    this._problem = '';
    this._code.value = '';
    this._dialog.show();
  }

  private get myCode(): string | undefined {
    const { myKey, settings } = this._lobby.value;
    return myKey && friendCode({ agent: myKey, nickname: settings.nickname });
  }

  private async copy() {
    await navigator.clipboard.writeText(this.myCode!);
    notify(msg('Copied.'));
  }

  private save() {
    const drawn =
      this.shadowRoot!.querySelector('sl-qr-code')!.shadowRoot!.querySelector('canvas')!;
    const picture = document.createElement('canvas');
    picture.width = drawn.width * (1 + (2 * QR_EDGE) / QR_SIZE);
    picture.height = picture.width;
    const context = picture.getContext('2d')!;
    context.fillStyle = 'white';
    context.fillRect(0, 0, picture.width, picture.height);
    const edge = (picture.width - drawn.width) / 2;
    context.drawImage(drawn, edge, edge);
    const link = document.createElement('a');
    link.href = picture.toDataURL('image/png');
    link.download = 'game-hub-friend-code.png';
    link.click();
  }

  private describe(added: AddedByCode): string {
    const name = 'nickname' in added ? get(this._mossStore.safety.mask)(added.nickname) : '';
    switch (added.result) {
      case 'invalid':
        return msg('That is not a friend code of Game Hub.');
      case 'mine':
        return msg('That is your own code.');
      case 'known':
        return msg(str`${name} is on your list already.`);
      case 'asked':
        return msg(str`${name} gets your friend request when you are both online.`);
      case 'friends':
        return msg(str`You and ${name} are friends now.`);
    }
  }

  private async add(text: string) {
    if (this._adding) return;
    this._adding = true;
    try {
      const added = await this._mossStore.lobby.addFriendByCode(text);
      if (added.result === 'invalid' || added.result === 'mine') {
        this._problem = this.describe(added);
        return;
      }
      this._dialog.hide();
      notify(this.describe(added));
    } catch (e) {
      console.error('[lobby]', e);
      notifyError(msg('That did not work. Try again in a moment.'));
    } finally {
      this._adding = false;
    }
  }

  private async addPicture() {
    const file = this._picture.files?.[0];
    this._picture.value = '';
    if (!file) return;
    const text = await readQrFile(file).catch(() => undefined);
    if (text) await this.add(text);
    else this._problem = msg('No QR code was found in that picture.');
  }

  private renderMine(code: string) {
    return html`
      <section>
        <h3>${msg('Your code')}</h3>
        <div class="qr">
          <sl-qr-code
            value=${code}
            size=${QR_SIZE}
            error-correction="M"
            label=${msg('Your friend code')}
          ></sl-qr-code>
        </div>
        <p class="game-card-note">
          ${msg('Whoever has it can send you a friend request. You still decide.')}
        </p>
        <div class="row">
          <button class="hub-outline-button" @click=${() => this.copy()}>
            <sl-icon .src=${wrapPathInSvg(mdiContentCopy)}></sl-icon>${msg('Copy as text')}
          </button>
          <button class="hub-outline-button" @click=${() => this.save()}>
            <sl-icon .src=${wrapPathInSvg(mdiDownload)}></sl-icon>${msg('Save picture')}
          </button>
        </div>
      </section>
    `;
  }

  private renderAdd() {
    return html`
      <section>
        <h3>${msg('Add a friend')}</h3>
        ${this._scanning
          ? html`<qr-camera @qr-code=${(e: CustomEvent<string>) => this.add(e.detail)}></qr-camera>
              <p class="game-card-note">${msg('Hold their code in front of the camera.')}</p>`
          : ''}
        <div class="row">
          <button
            class="hub-outline-button"
            @click=${() => {
              this._problem = '';
              this._scanning = !this._scanning;
            }}
          >
            <sl-icon .src=${wrapPathInSvg(mdiCamera)}></sl-icon>${this._scanning
              ? msg('Stop camera')
              : msg('Scan with camera')}
          </button>
          <button class="hub-outline-button" @click=${() => this._picture.click()}>
            <sl-icon .src=${wrapPathInSvg(mdiImageOutline)}></sl-icon>${msg('Open a picture')}
          </button>
          <input
            id="picture"
            type="file"
            accept="image/*"
            hidden
            @change=${() => this.addPicture()}
          />
        </div>
        <form
          class="row"
          @submit=${(e: Event) => {
            e.preventDefault();
            void this.add(this._code.value);
          }}
        >
          <input
            id="code"
            required
            aria-label=${msg('Their code as text')}
            placeholder=${msg('Or paste their code')}
          />
          <button class="moss-button-play" type="submit">${msg('Add')}</button>
        </form>
        ${this._problem ? html`<p class="problem" role="alert">${this._problem}</p>` : ''}
      </section>
    `;
  }

  render() {
    const code = this.myCode;
    return html`
      <moss-dialog
        width="720px"
        contentPadding="32px 40px"
        @sl-hide=${() => (this._scanning = false)}
      >
        <span slot="header">${msg('Friend codes')}</span>
        <div slot="content">${code ? this.renderMine(code) : ''} ${this.renderAdd()}</div>
      </moss-dialog>
    `;
  }

  static styles = [
    mossStyles,
    hubStyles,
    css`
      [slot='content'] {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 32px;
      }
      section {
        display: flex;
        flex-direction: column;
        gap: 14px;
        min-width: 0;
      }
      h3,
      p {
        margin: 0;
      }
      h3 {
        font-size: 15px;
      }
      .row {
        flex-wrap: wrap;
        gap: 8px;
      }
      /* Scanners need dark on light, whatever the theme is. */
      .qr {
        align-self: flex-start;
        padding: 20px;
        border-radius: 12px;
        background: white; /* color-check-ignore: a QR code is black on white */
      }
      sl-qr-code {
        display: block;
      }
      form {
        align-items: center;
      }
      #code {
        box-sizing: border-box;
        flex: 1;
        min-width: 0;
        height: 42px;
        padding: 0 12px;
        border: 1px solid var(--moss-color-border);
        border-radius: 8px;
        font: inherit;
        font-size: 14px;
        color: var(--moss-color-text);
        background: var(--moss-color-app-bg);
      }
      .problem {
        font-size: 13px;
        color: var(--moss-color-danger);
      }
    `,
  ];
}
