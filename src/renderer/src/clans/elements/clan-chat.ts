import { consume } from '@lit/context';
import { localized, msg, str } from '@lit/localize';
import { StoreSubscriber } from '@holochain-open-dev/stores';
import { notifyError, wrapPathInSvg } from '@holochain-open-dev/elements';
import { mdiAccountCancelOutline, mdiDeleteOutline } from '@mdi/js';
import DOMPurify from 'dompurify';
import { css, html, LitElement, nothing } from 'lit';
import { customElement, query, state } from 'lit/decorators.js';
import { repeat } from 'lit/directives/repeat.js';
import { unsafeHTML } from 'lit/directives/unsafe-html.js';

import '@shoelace-style/shoelace/dist/components/icon/icon.js';
import '@shoelace-style/shoelace/dist/components/tooltip/tooltip.js';

import { mossStoreContext } from '../../context.js';
import { inputKeyAction } from '../../groups/elements/foyer-input-keys.js';
import { foyerMessageHtml, HEARTH_MARKDOWN_SANITIZE } from '../../groups/elements/foyer-text.js';
import { foyerTime } from '../../groups/elements/foyer-time.js';
import type { MossStore } from '../../moss-store.js';
import { openSafetyDialog } from '../../safety/open-safety.js';
import { hubStyles, mossStyles } from '../../shared-styles.js';
import { sendIcon } from '../../ui/icons.js';
import { MAX_MESSAGE_LENGTH, type ChatMessage } from '../clan-chat.js';

/** Close enough to the end to follow new messages. */
const NEAR_END_PX = 80;

/** What the members of my clan write to each other. */
@localized()
@customElement('clan-chat')
export class ClanChatElement extends LitElement {
  @consume({ context: mossStoreContext, subscribe: true })
  private _mossStore!: MossStore;

  private _chat = new StoreSubscriber(
    this,
    () => this._mossStore.clans.chat.state,
    () => [this._mossStore],
  );

  private _clans = new StoreSubscriber(
    this,
    () => this._mossStore.clans.state,
    () => [this._mossStore],
  );

  private _lobby = new StoreSubscriber(
    this,
    () => this._mossStore.lobby.state,
    () => [this._mossStore],
  );

  private _mask = new StoreSubscriber(
    this,
    () => this._mossStore.safety.mask,
    () => [this._mossStore],
  );

  @query('#messages')
  private _list!: HTMLElement;

  @state()
  private _text = '';

  private _followsEnd = true;

  private _look = () => this._mossStore.clans.chat.look();

  connectedCallback() {
    super.connectedCallback();
    window.addEventListener('focus', this._look);
  }

  firstUpdated() {
    this._mossStore.clans.chat.setOpen(true);
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    window.removeEventListener('focus', this._look);
    this._mossStore.clans.chat.setOpen(false);
  }

  updated() {
    if (this._followsEnd) this._list.scrollTop = this._list.scrollHeight;
  }

  private onScroll() {
    const { scrollHeight, scrollTop, clientHeight } = this._list;
    this._followsEnd = scrollHeight - scrollTop - clientHeight < NEAR_END_PX;
  }

  private async send() {
    const text = this._text;
    if (!text.trim()) return;
    this._text = '';
    this._followsEnd = true;
    try {
      await this._mossStore.clans.chat.say(text);
    } catch (e) {
      console.error('[clan]', e);
      if (!this._text) this._text = text;
      notifyError(msg('The message was not sent'));
    }
  }

  private async takeBack({ hash }: ChatMessage) {
    try {
      await this._mossStore.clans.chat.takeBack(hash);
    } catch (e) {
      console.error('[clan]', e);
      notifyError(msg('That did not work. Try again in a moment.'));
    }
  }

  private openSafety({ lobbyKey, nickname }: ChatMessage) {
    const said = this._chat.value.messages
      .filter((m) => m.lobbyKey === lobbyKey)
      .map(({ text, at }) => ({ text, at }));
    openSafetyDialog({ place: 'lobby', agent: lobbyKey, nickname, said });
  }

  private renderAction(message: ChatMessage, name: string) {
    if (message.mine && message.earlier) return nothing;
    const [title, label, icon, action] = message.mine
      ? [
          msg('Delete for everybody'),
          msg('Delete for everybody'),
          mdiDeleteOutline,
          () => this.takeBack(message),
        ]
      : [
          msg('Block or report'),
          msg(str`Block or report ${name}`),
          mdiAccountCancelOutline,
          () => this.openSafety(message),
        ];
    return html`<sl-tooltip content=${title}>
      <button class="action" aria-label=${label} @click=${action}>
        <sl-icon .src=${wrapPathInSvg(icon)}></sl-icon>
      </button>
    </sl-tooltip>`;
  }

  private renderMessage(message: ChatMessage, before: ChatMessage | undefined) {
    const { mine, at, lobbyKey } = message;
    const name = this._mask.value(message.nickname);
    const text = mine ? message.text : this._mask.value(message.text);
    const goesOn = before?.lobbyKey === lobbyKey && at - before.at < 5 * 60_000;
    return html`
      <li class="${mine ? 'mine' : ''} ${goesOn ? 'goes-on' : ''}">
        ${goesOn
          ? nothing
          : html`<div class="by">
              <strong>${mine ? msg('You') : name}</strong>
              <span class="game-card-note">${foyerTime(at)}</span>
            </div>`}
        <div class="line">
          <div class="bubble">
            ${unsafeHTML(DOMPurify.sanitize(foyerMessageHtml(text), HEARTH_MARKDOWN_SANITIZE))}
          </div>
          ${this.renderAction(message, name)}
        </div>
      </li>
    `;
  }

  private renderInput() {
    if (this._clans.value.clan?.info?.status !== 'open') return nothing;
    return html`
      <form
        @submit=${(e: SubmitEvent) => {
          e.preventDefault();
          void this.send();
        }}
      >
        <textarea
          rows="1"
          maxlength=${MAX_MESSAGE_LENGTH}
          aria-label=${msg('Message to the clan')}
          placeholder=${msg('Message to the clan')}
          .value=${this._text}
          @input=${(e: Event) => (this._text = (e.target as HTMLTextAreaElement).value)}
          @keydown=${(e: KeyboardEvent) => {
            if (inputKeyAction(e, false) !== 'send') return;
            e.preventDefault();
            void this.send();
          }}
        ></textarea>
        <sl-tooltip content=${msg('Send')}>
          <button
            class="moss-button send"
            type="submit"
            aria-label=${msg('Send')}
            ?disabled=${!this._text.trim()}
          >
            ${sendIcon(18)}
          </button>
        </sl-tooltip>
      </form>
    `;
  }

  render() {
    const blocked = new Set(this._lobby.value.settings.blocked);
    const messages = this._chat.value.messages.filter((m) => m.mine || !blocked.has(m.lobbyKey));
    return html`
      <div id="messages" tabindex="0" role="log" @scroll=${() => this.onScroll()}>
        <p class="game-card-note about">
          ${msg(
            'Only members can read this, also those who join later. Messages disappear from the chat after 30 days.',
          )}
        </p>
        <ul>
          ${repeat(
            messages,
            (m) => m.hash,
            (m, i) => this.renderMessage(m, messages[i - 1]),
          )}
        </ul>
      </div>
      ${this.renderInput()}
    `;
  }

  static styles = [
    mossStyles,
    hubStyles,
    css`
      :host {
        display: flex;
        flex-direction: column;
        overflow: hidden;
      }
      #messages {
        flex: 1;
        min-height: 0;
        overflow-y: auto;
        padding: 14px;
      }
      .about {
        margin: 0 0 12px;
        text-align: center;
      }
      ul {
        list-style: none;
        margin: 0;
        padding: 0;
      }
      li {
        display: flex;
        flex-direction: column;
        align-items: flex-start;
        margin-top: 12px;
      }
      li.goes-on {
        margin-top: 4px;
      }
      li.mine {
        align-items: flex-end;
      }
      .by {
        display: flex;
        align-items: baseline;
        gap: 8px;
        margin-bottom: 4px;
        font-size: 13px;
        overflow-wrap: anywhere;
      }
      .line {
        display: flex;
        align-items: center;
        gap: 6px;
        max-width: 85%;
      }
      .mine .line {
        flex-direction: row-reverse;
      }
      .bubble {
        min-width: 0;
        padding: 7px 12px;
        border-radius: 12px;
        font-size: 14px;
        line-height: 1.4;
        overflow-wrap: anywhere;
        background: var(--moss-color-surface);
        border: 1px solid var(--moss-color-border);
      }
      .mine .bubble {
        color: var(--moss-color-text-on-accent);
        background: var(--moss-color-accent);
        border-color: var(--moss-color-accent);
      }
      .bubble p,
      .bubble ul,
      .bubble ol,
      .bubble pre,
      .bubble blockquote {
        margin: 0;
      }
      .bubble li {
        display: list-item;
        margin: 0;
      }
      .bubble ul,
      .bubble ol {
        padding-left: 20px;
        list-style: revert;
      }
      .bubble pre {
        white-space: pre-wrap;
      }
      .bubble a {
        color: inherit;
        text-decoration: underline;
      }
      .action {
        display: flex;
        padding: 4px;
        border: none;
        border-radius: 6px;
        font-size: 16px;
        color: var(--moss-color-text-muted);
        background: none;
        cursor: pointer;
        opacity: 0;
      }
      li:hover .action,
      .action:focus-visible {
        opacity: 1;
      }
      form {
        display: flex;
        align-items: flex-end;
        gap: 8px;
        padding: 10px;
        border-top: 1px solid var(--moss-color-border);
      }
      textarea {
        box-sizing: border-box;
        flex: 1;
        min-width: 0;
        max-height: 120px;
        padding: 10px 12px;
        border: 1px solid var(--moss-color-border);
        border-radius: 8px;
        font: inherit;
        font-size: 14px;
        resize: none;
        field-sizing: content;
        color: var(--moss-color-text);
        background: var(--moss-color-app-bg);
      }
      .send {
        height: 40px;
        padding: 0 14px;
      }
      .send[disabled] {
        opacity: 0.5;
      }
    `,
  ];
}
