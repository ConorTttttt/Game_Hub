import { localized, msg } from '@lit/localize';
import { css, html, LitElement } from 'lit';
import { customElement, property } from 'lit/decorators.js';

import '@shoelace-style/shoelace/dist/components/spinner/spinner.js';

import { hubStyles, mossStyles } from '../../shared-styles.js';
import { MAX_ABOUT, MAX_CLAN_NAME } from '../clan-messages.js';
import type { ClanInfo } from '../clan-store.js';

export type ClanFormValue = Pick<ClanInfo, 'name' | 'tag' | 'about'>;

/**
 * What a clan is called.
 *
 * @fires clan-form-submit - With a `ClanFormValue`
 */
@localized()
@customElement('clan-form')
export class ClanForm extends LitElement {
  @property({ attribute: false })
  value: ClanFormValue | undefined;

  @property()
  action = '';

  @property({ type: Boolean })
  busy = false;

  private submit(e: SubmitEvent) {
    e.preventDefault();
    const data = new FormData(e.target as HTMLFormElement);
    const text = (field: keyof ClanFormValue) => String(data.get(field)).trim();
    const detail: ClanFormValue = { name: text('name'), tag: text('tag'), about: text('about') };
    this.dispatchEvent(new CustomEvent<ClanFormValue>('clan-form-submit', { detail }));
  }

  render() {
    return html`
      <form @submit=${(e: SubmitEvent) => this.submit(e)}>
        <label>
          ${msg('Name')}
          <input
            name="name"
            required
            maxlength=${MAX_CLAN_NAME}
            pattern=".*\\S.*"
            .value=${this.value?.name ?? ''}
          />
        </label>
        <label>
          ${msg('Tag (2 to 5 letters or digits)')}
          <input
            name="tag"
            required
            minlength="2"
            maxlength="5"
            pattern="[\\p{L}\\p{N}]{2,5}"
            .value=${this.value?.tag ?? ''}
          />
        </label>
        <label>
          ${msg('About (optional)')}
          <textarea
            name="about"
            rows="2"
            maxlength=${MAX_ABOUT}
            .value=${this.value?.about ?? ''}
          ></textarea>
        </label>
        <button class="moss-button-play" type="submit" ?disabled=${this.busy}>
          ${this.busy ? html`<sl-spinner></sl-spinner>` : ''}${this.action}
        </button>
      </form>
    `;
  }

  static styles = [
    mossStyles,
    hubStyles,
    css`
      form {
        display: flex;
        flex-direction: column;
        gap: 14px;
      }
      label {
        display: flex;
        flex-direction: column;
        gap: 6px;
        font-size: 13px;
        font-weight: 500;
      }
      input,
      textarea {
        box-sizing: border-box;
        width: 100%;
        padding: 10px 12px;
        border: 1px solid var(--moss-color-border);
        border-radius: 8px;
        font: inherit;
        font-size: 14px;
        resize: vertical;
        color: var(--moss-color-text);
        background: var(--moss-color-app-bg);
      }
    `,
  ];
}
