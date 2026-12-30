import { consume } from '@lit/context';
import { localized, msg, str } from '@lit/localize';
import { notify } from '@holochain-open-dev/elements';
import { get, StoreSubscriber } from '@holochain-open-dev/stores';
import { css, html, LitElement, nothing } from 'lit';
import { customElement, query, state } from 'lit/decorators.js';

import { mossStoreContext } from '../../context.js';
import type { MossStore } from '../../moss-store.js';
import { hubStyles, mossStyles } from '../../shared-styles.js';
import '../../ui/moss-dialog.js';
import type { MossDialog } from '../../ui/moss-dialog.js';
import { SAFETY_DIALOG_EVENT } from '../open-safety.js';
import { recipients } from '../report-mail.js';
import type { Moderator } from '../moderators.js';
import {
  MAX_NOTE,
  REPORT_REASONS,
  type ReportReason,
  type SafetySubject,
} from '../safety-store.js';
import { reasonLabel } from './reason-label.js';

/** Blocks a player, writes a report about them, or both. */
@localized()
@customElement('safety-dialog')
export class SafetyDialog extends LitElement {
  @consume({ context: mossStoreContext, subscribe: true })
  private _mossStore!: MossStore;

  @query('moss-dialog')
  private _dialog!: MossDialog;

  @state()
  private _subject: SafetySubject | undefined;

  @state()
  private _block = true;

  @state()
  private _report = false;

  @state()
  private _reason: ReportReason | undefined;

  @state()
  private _note = '';

  private _moderators = new StoreSubscriber(
    this,
    () => this._mossStore.moderators.list,
    () => [this._mossStore],
  );

  private _listener = (e: Event) => {
    void this._mossStore.moderators.refreshIfOld();
    this._subject = (e as CustomEvent<SafetySubject>).detail;
    this._block = true;
    this._report = false;
    this._reason = undefined;
    this._note = '';
    void this._dialog.show();
  };

  connectedCallback() {
    super.connectedCallback();
    window.addEventListener(SAFETY_DIALOG_EVENT, this._listener);
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    window.removeEventListener(SAFETY_DIALOG_EVENT, this._listener);
  }

  /** The name as the pages show it, so with filtered words covered. */
  private get name(): string {
    return get(this._mossStore.safety.mask)(this._subject?.nickname ?? '');
  }

  private get ready(): boolean {
    return (this._block || this._report) && (!this._report || !!this._reason);
  }

  /** The moderators who would get this report. */
  private get receivers(): Moderator[] {
    if (!this._subject) return [];
    return recipients(
      { player: this._subject },
      this._moderators.value,
      get(this._mossStore.lobby.state),
    );
  }

  private confirm() {
    const { safety } = this._mossStore;
    const subject = this._subject;
    if (!subject || !this.ready) return;
    const sent = this.receivers.length > 0;
    if (this._report) safety.report(subject, this._reason!, this._note, sent);
    if (this._block) safety.block(subject);
    void this._dialog.hide();
    const done =
      this._report && this._block
        ? sent
          ? msg(str`${this.name} is blocked, and the report goes to the moderators`)
          : msg(str`${this.name} is blocked, and the report is saved on this computer`)
        : this._report
          ? sent
            ? msg('The report goes to the moderators')
            : msg('The report is saved on this computer')
          : msg(str`${this.name} is blocked`);
    notify(done);
  }

  private confirmLabel(): string {
    if (!this._report) return msg('Block');
    const send = this.receivers.length > 0;
    if (this._block) return send ? msg('Block and send report') : msg('Block and save report');
    return send ? msg('Send report') : msg('Save report');
  }

  private whoGetsIt(): string {
    const names = this.receivers.map((m) => m.name).join(', ');
    return names
      ? msg(
          str`Goes to the moderators: ${names}. They see your nickname, and get it when you and they are in the lobby at the same time.`,
        )
      : msg(
          'For now a report stays on this computer, under Settings, Safety. Nobody else receives it.',
        );
  }

  private renderReport(subject: SafetySubject) {
    return html`
      <div class="report">
        <div class="reasons" role="group" aria-label=${msg('Reason')}>
          ${REPORT_REASONS.map(
            (reason) => html`
              <button
                class="hub-pill ${this._reason === reason ? 'selected' : ''}"
                aria-pressed=${this._reason === reason ? 'true' : 'false'}
                @click=${() => (this._reason = reason)}
              >
                ${reasonLabel(reason)}
              </button>
            `,
          )}
        </div>
        <textarea
          aria-label=${msg('What happened?')}
          placeholder=${msg('What happened? (optional)')}
          maxlength=${MAX_NOTE}
          rows="3"
          .value=${this._note}
          @input=${(e: Event) => (this._note = (e.target as HTMLTextAreaElement).value)}
        ></textarea>
        <span class="game-card-note">
          ${subject.said.length > 0
            ? msg('The report includes the latest messages that you can see from this player.')
            : nothing}
          ${this.whoGetsIt()}
        </span>
      </div>
    `;
  }

  private renderContent(subject: SafetySubject) {
    return html`
      <label>
        <input
          type="checkbox"
          .checked=${this._block}
          @change=${(e: Event) => (this._block = (e.target as HTMLInputElement).checked)}
        />
        <span>
          <strong>${msg('Block this player')}</strong>
          <span class="game-card-note"
            >${subject.place === 'lobby'
              ? msg(
                  'You no longer see their adverts, requests or messages in the lobby, and you look offline to them. Adverts that you post stay public.',
                )
              : msg(
                  'In all your parties you no longer see their messages or hear them, and you look offline to them. Games do not know about it, so you can still meet in a game.',
                )}</span
          >
        </span>
      </label>
      <label>
        <input
          type="checkbox"
          .checked=${this._report}
          @change=${(e: Event) => (this._report = (e.target as HTMLInputElement).checked)}
        />
        <span>
          <strong>${msg('Write a report')}</strong>
          <span class="game-card-note">${msg('Keeps what happened and what they wrote.')}</span>
        </span>
      </label>
      ${this._report ? this.renderReport(subject) : nothing}
      <button class="moss-button" ?disabled=${!this.ready} @click=${() => this.confirm()}>
        ${this.confirmLabel()}
      </button>
    `;
  }

  render() {
    const subject = this._subject;
    return html`
      <moss-dialog width="520px" contentPadding="32px 40px">
        <span slot="header">${this.name}</span>
        <div slot="content" class="column">${subject ? this.renderContent(subject) : nothing}</div>
      </moss-dialog>
    `;
  }

  static styles = [
    mossStyles,
    hubStyles,
    css`
      [slot='header'] {
        overflow-wrap: anywhere;
      }
      [slot='content'] {
        gap: 16px;
        color: var(--moss-color-text);
      }
      label {
        display: flex;
        align-items: flex-start;
        gap: 12px;
        font-size: 14px;
        cursor: pointer;
      }
      input[type='checkbox'] {
        flex: 0 0 auto;
        width: 18px;
        height: 18px;
        margin: 0;
        accent-color: var(--moss-color-accent);
      }
      .game-card-note {
        display: block;
        margin-top: 2px;
        white-space: normal;
      }
      .report {
        display: flex;
        flex-direction: column;
        gap: 12px;
        padding-left: 30px;
      }
      .reasons {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
      }
      textarea {
        box-sizing: border-box;
        width: 100%;
        padding: 10px;
        border: 1px solid var(--moss-color-border);
        border-radius: 8px;
        background: var(--moss-color-surface);
        color: var(--moss-color-text);
        font: inherit;
        font-size: 14px;
        resize: vertical;
      }
      .moss-button {
        align-self: flex-end;
      }
    `,
  ];
}
