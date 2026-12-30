import { consume } from '@lit/context';
import { localized, msg, str } from '@lit/localize';
import { StoreSubscriber } from '@holochain-open-dev/stores';
import { notify, wrapPathInSvg } from '@holochain-open-dev/elements';
import { mdiContentCopy, mdiTrashCanOutline } from '@mdi/js';
import { css, html, LitElement, nothing } from 'lit';
import { customElement } from 'lit/decorators.js';

import '@shoelace-style/shoelace/dist/components/icon/icon.js';
import '@shoelace-style/shoelace/dist/components/tooltip/tooltip.js';

import { mossStoreContext } from '../../context.js';
import type { MossStore } from '../../moss-store.js';
import { hubStyles, mossStyles } from '../../shared-styles.js';
import { recipients } from '../report-mail.js';
import type { PlayerReport, ReceivedReport } from '../safety-store.js';
import { placeLabel, reasonLabel } from './reason-label.js';

/** The reports that I wrote and, for a moderator, those that others sent. */
@localized()
@customElement('safety-reports')
export class SafetyReports extends LitElement {
  @consume({ context: mossStoreContext, subscribe: true })
  private _mossStore!: MossStore;

  private _safety = new StoreSubscriber(
    this,
    () => this._mossStore.safety.state,
    () => [this._mossStore],
  );

  private _lobby = new StoreSubscriber(
    this,
    () => this._mossStore.lobby.state,
    () => [this._mossStore],
  );

  private _moderators = new StoreSubscriber(
    this,
    () => this._mossStore.moderators.list,
    () => [this._mossStore],
  );

  /**
   * Somebody who just became a moderator looks here first, so the list is read whenever
   * this comes into view. The settings keep their pages while they are closed.
   */
  private _inView = new IntersectionObserver((entries) => {
    if (entries.at(-1)?.isIntersecting) void this._mossStore.moderators.refresh();
  });

  connectedCallback() {
    super.connectedCallback();
    this._inView.observe(this);
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    this._inView.disconnect();
  }

  private time(at: number): string {
    return new Intl.DateTimeFormat(this._mossStore.persistedStore.locale.value(), {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(at);
  }

  private where({ player }: PlayerReport): string {
    return player.party?.name || placeLabel(player.place);
  }

  private async copyText(text: string) {
    await navigator.clipboard.writeText(text);
    notify(msg('Copied to clipboard'));
  }

  private copyReport(report: PlayerReport, sender?: ReceivedReport) {
    const { player, said, note } = report;
    const lines = [
      `${player.nickname} (${player.agent})`,
      `${this.where(report)}, ${this.time(report.at)}`,
      reasonLabel(report.reason),
      note,
      ...said.map(({ text, at }) => `> ${at ? `${this.time(at)}: ` : ''}${text}`),
      sender ? msg(str`Reported by ${`${sender.nickname} (${sender.from})`}`) : '',
    ];
    return this.copyText(lines.filter((line) => line).join('\n'));
  }

  private renderIconButton(label: string, icon: string, onClick: () => void) {
    return html`
      <sl-tooltip content=${label}>
        <button class="hub-outline-button icon-action" aria-label=${label} @click=${onClick}>
          <sl-icon .src=${wrapPathInSvg(icon)}></sl-icon>
        </button>
      </sl-tooltip>
    `;
  }

  private renderReport(
    report: PlayerReport,
    status: unknown,
    remove: () => void,
    sender?: ReceivedReport,
  ) {
    const { player, note, said } = report;
    return html`
      <li class="report">
        <div class="text">
          <strong>${player.nickname} · ${reasonLabel(report.reason)}</strong>
          <span class="game-card-note">${this.where(report)} · ${this.time(report.at)}</span>
          ${note ? html`<span class="note">${note}</span>` : nothing}
          ${said.length > 0
            ? html`<details>
                <summary>${msg('What they wrote')}</summary>
                ${said.map(({ text }) => html`<blockquote>${text}</blockquote>`)}
              </details>`
            : nothing}
          <span class="game-card-note">${status}</span>
        </div>
        ${this.renderIconButton(
          msg('Copy'),
          mdiContentCopy,
          () => void this.copyReport(report, sender),
        )}
        ${this.renderIconButton(msg('Delete'), mdiTrashCanOutline, remove)}
      </li>
    `;
  }

  private renderStatus(report: PlayerReport) {
    const moderators = this._moderators.value;
    const { id, receivedBy } = report;
    if (receivedBy && receivedBy.length > 0) {
      const names = receivedBy.map(
        (key) => moderators.find((m) => m.key === key)?.name ?? key.slice(0, 12),
      );
      return msg(str`Received by ${names.join(', ')}`);
    }
    if (recipients(report, moderators, this._lobby.value).length === 0) {
      return msg('Only on this computer');
    }
    if (receivedBy) {
      return msg('Waiting. It is sent when you and a moderator are in the lobby at the same time.');
    }
    return html`${msg('Only on this computer')}
      <button class="hub-outline-button" @click=${() => this._mossStore.safety.sendReport(id)}>
        ${msg('Send to moderators')}
      </button>`;
  }

  private renderOwn() {
    const { reports } = this._safety.value;
    const { safety } = this._mossStore;
    return html`
      <section>
        <h3 class="hub-heading">${msg('Your reports')}</h3>
        ${reports.length === 0
          ? html`<p class="game-card-note">${msg('You have not written a report.')}</p>`
          : html`<ul class="own">
              ${reports.map((report) =>
                this.renderReport(report, this.renderStatus(report), () =>
                  safety.deleteReport(report.id),
                ),
              )}
            </ul>`}
      </section>
    `;
  }

  private renderInbox() {
    const { inbox } = this._safety.value;
    const { myKey } = this._lobby.value;
    const isModerator = this._moderators.value.some((m) => m.key === myKey);
    if (!isModerator && inbox.length === 0) return nothing;
    const { safety } = this._mossStore;
    return html`
      <section>
        <h3 class="hub-heading">${msg('Reports from players')}</h3>
        <p class="game-card-note">
          ${msg(
            'You get these as a moderator, while you are in the lobby. A report is what its sender says, and nobody has checked it.',
          )}
        </p>
        <ul class="inbox">
          ${inbox.map((received) =>
            this.renderReport(
              received.report,
              msg(str`Reported by ${received.nickname}`),
              () => safety.deleteReceived(received),
              received,
            ),
          )}
        </ul>
      </section>
    `;
  }

  private renderKey() {
    const { myKey } = this._lobby.value;
    if (!myKey) return nothing;
    return html`
      <section>
        <h3 class="hub-heading">${msg('Your lobby key')}</h3>
        <div class="row heading">
          <span class="game-card-note">
            ${msg('Game Hub needs this key to make you a moderator. It is not secret.')}
          </span>
          <button class="hub-outline-button" @click=${() => this.copyText(myKey)}>
            ${msg('Copy key')}
          </button>
        </div>
      </section>
    `;
  }

  render() {
    return html`${this.renderInbox()} ${this.renderOwn()} ${this.renderKey()}`;
  }

  static styles = [
    mossStyles,
    hubStyles,
    css`
      :host {
        display: block;
        color: var(--moss-color-text);
      }
      section {
        margin-bottom: 28px;
      }
      h3 {
        margin: 0;
      }
      p {
        margin: 4px 0 12px;
      }
      ul {
        list-style: none;
        margin: 0;
        padding: 0;
      }
      .own {
        margin-top: 12px;
      }
      .heading {
        align-items: center;
        justify-content: space-between;
        gap: 12px;
      }
      .game-card-note {
        white-space: normal;
      }
      li {
        display: flex;
        align-items: flex-start;
        gap: 8px;
        padding: 10px 0;
        border-top: 1px solid var(--moss-color-border);
      }
      .text {
        display: flex;
        flex-direction: column;
        flex: 1;
        min-width: 0;
        gap: 2px;
        font-size: 14px;
        overflow-wrap: anywhere;
      }
      .note {
        white-space: pre-wrap;
      }
      .icon-action {
        padding: 0 8px;
      }
      summary {
        cursor: pointer;
        font-size: 13px;
      }
      blockquote {
        margin: 6px 0 0;
        padding-left: 10px;
        border-left: 2px solid var(--moss-color-border);
        font-size: 13px;
        white-space: pre-wrap;
      }
    `,
  ];
}
