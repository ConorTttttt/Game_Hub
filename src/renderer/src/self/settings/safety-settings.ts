import { consume } from '@lit/context';
import { localized, msg, str } from '@lit/localize';
import { StoreSubscriber } from '@holochain-open-dev/stores';
import { notify, wrapPathInSvg } from '@holochain-open-dev/elements';
import { mdiContentCopy, mdiTrashCanOutline } from '@mdi/js';
import { css, html, LitElement, nothing } from 'lit';
import { customElement, state } from 'lit/decorators.js';

import '@shoelace-style/shoelace/dist/components/icon/icon.js';
import '@shoelace-style/shoelace/dist/components/switch/switch.js';
import '@shoelace-style/shoelace/dist/components/tooltip/tooltip.js';

import { mossStoreContext } from '../../context.js';
import type { MossStore } from '../../moss-store.js';
import { reasonLabel } from '../../safety/elements/reason-label.js';
import type { Place, PlayerReport } from '../../safety/safety-store.js';
import { parseWords } from '../../safety/word-filter.js';
import { hubStyles, mossStyles } from '../../shared-styles.js';

/** The words that I filter, whom I blocked, and the reports that I wrote. */
@localized()
@customElement('moss-safety-settings')
export class MossSafetySettings extends LitElement {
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

  /** What I typed and did not save yet. */
  @state()
  private _draft: string | undefined;

  private saveWords(text: string) {
    this._mossStore.safety.setWordFilter({ words: parseWords(text) });
    this._draft = undefined;
  }

  private renderFilter() {
    const { on, words } = this._safety.value.wordFilter;
    const saved = words.join('\n');
    const text = this._draft ?? saved;
    return html`
      <section>
        <sl-switch
          .checked=${on}
          @sl-change=${(e: Event) =>
            this._mossStore.safety.setWordFilter({ on: (e.target as HTMLInputElement).checked })}
          ><span class="hub-heading">${msg('Word filter')}</span></sl-switch
        >
        <p class="game-card-note">
          ${msg(
            'Covers these words with dots in party chat, lobby names, statuses and adverts. Only you see the difference, and games are not covered.',
          )}
        </p>
        ${on
          ? html`
              <textarea
                aria-label=${msg('Words to cover')}
                placeholder=${msg('One word or phrase per line')}
                rows="5"
                .value=${text}
                @input=${(e: Event) => (this._draft = (e.target as HTMLTextAreaElement).value)}
              ></textarea>
              <div class="row heading">
                <span class="game-card-note"
                  >${msg(
                    'A star at the end covers every ending: “spoil*” also covers “spoiler”.',
                  )}</span
                >
                ${text === saved
                  ? nothing
                  : html`<button class="hub-outline-button" @click=${() => this.saveWords(text)}>
                      ${msg('Save')}
                    </button>`}
              </div>
            `
          : nothing}
      </section>
    `;
  }

  private placeLabel(place: Place): string {
    return place === 'lobby' ? msg('In the lobby') : msg('In parties');
  }

  private renderBlocked() {
    const { blocked, blockedNames } = this._lobby.value.settings;
    const { safety, lobby } = this._mossStore;
    const players = [
      ...blocked.map((agent) => ({
        agent,
        nickname: blockedNames[agent],
        place: 'lobby' as const,
        unblock: () => lobby.unblock(agent),
      })),
      ...this._safety.value.blockedMembers.map(({ agent, nickname }) => ({
        agent,
        nickname,
        place: 'party' as const,
        unblock: () => safety.unblockMember(agent),
      })),
    ];
    return html`
      <section>
        <h3 class="hub-heading">${msg('Blocked players')}</h3>
        ${players.length === 0
          ? html`<p class="game-card-note">${msg('You have not blocked anybody.')}</p>`
          : html`<ul>
              ${players.map(({ agent, nickname, place, unblock }) => {
                const name = nickname || agent.slice(0, 12);
                return html`<li class="blocked">
                  <span class="text"
                    ><strong>${name}</strong>
                    <span class="game-card-note">${this.placeLabel(place)}</span></span
                  >
                  <button
                    class="hub-outline-button"
                    aria-label=${msg(str`Unblock ${name}`)}
                    @click=${unblock}
                  >
                    ${msg('Unblock')}
                  </button>
                </li>`;
              })}
            </ul>`}
      </section>
    `;
  }

  private time(at: number): string {
    return new Intl.DateTimeFormat(this._mossStore.persistedStore.locale.value(), {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(at);
  }

  private where({ player }: PlayerReport): string {
    return player.party?.name || this.placeLabel(player.place);
  }

  private async copy(report: PlayerReport) {
    const { player, said, note } = report;
    const lines = [
      `${player.nickname} (${player.agent})`,
      `${this.where(report)}, ${this.time(report.at)}`,
      reasonLabel(report.reason),
      note,
      ...said.map(({ text, at }) => `> ${at ? `${this.time(at)}: ` : ''}${text}`),
    ];
    await navigator.clipboard.writeText(lines.filter((line) => line).join('\n'));
    notify(msg('Copied to clipboard'));
  }

  private renderReport(report: PlayerReport) {
    const { id, player, note, said } = report;
    return html`
      <li class="report">
        <div class="text">
          <strong>${player.nickname} · ${reasonLabel(report.reason)}</strong>
          <span class="game-card-note">${this.where(report)} · ${this.time(report.at)}</span>
          ${note ? html`<span>${note}</span>` : nothing}
          ${said.length > 0
            ? html`<details>
                <summary>${msg('What they wrote')}</summary>
                ${said.map(({ text }) => html`<blockquote>${text}</blockquote>`)}
              </details>`
            : nothing}
        </div>
        <sl-tooltip content=${msg('Copy')}>
          <button
            class="hub-outline-button icon-action"
            aria-label=${msg('Copy')}
            @click=${() => this.copy(report)}
          >
            <sl-icon .src=${wrapPathInSvg(mdiContentCopy)}></sl-icon>
          </button>
        </sl-tooltip>
        <sl-tooltip content=${msg('Delete')}>
          <button
            class="hub-outline-button icon-action"
            aria-label=${msg('Delete')}
            @click=${() => this._mossStore.safety.deleteReport(id)}
          >
            <sl-icon .src=${wrapPathInSvg(mdiTrashCanOutline)}></sl-icon>
          </button>
        </sl-tooltip>
      </li>
    `;
  }

  private renderReports() {
    const { reports } = this._safety.value;
    return html`
      <section>
        <h3 class="hub-heading">${msg('Your reports')}</h3>
        <p class="game-card-note">
          ${msg('They are only on this computer. Copy one to send it to somebody yourself.')}
        </p>
        ${reports.length > 0
          ? html`<ul>
              ${reports.map((report) => this.renderReport(report))}
            </ul>`
          : nothing}
      </section>
    `;
  }

  render() {
    return html`${this.renderFilter()} ${this.renderBlocked()} ${this.renderReports()}`;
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
      .heading {
        align-items: center;
        justify-content: space-between;
        gap: 12px;
      }
      .game-card-note {
        white-space: normal;
      }
      textarea {
        box-sizing: border-box;
        width: 100%;
        padding: 10px;
        margin-bottom: 8px;
        border: 1px solid var(--moss-color-border);
        border-radius: 8px;
        background: var(--moss-color-surface);
        color: var(--moss-color-text);
        font: inherit;
        font-size: 14px;
        resize: vertical;
      }
      li {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 10px 0;
        border-top: 1px solid var(--moss-color-border);
      }
      .report {
        align-items: flex-start;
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
