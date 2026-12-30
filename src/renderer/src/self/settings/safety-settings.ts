import { consume } from '@lit/context';
import { localized, msg, str } from '@lit/localize';
import { StoreSubscriber } from '@holochain-open-dev/stores';
import { css, html, LitElement, nothing } from 'lit';
import { customElement, state } from 'lit/decorators.js';

import '@shoelace-style/shoelace/dist/components/switch/switch.js';

import { mossStoreContext } from '../../context.js';
import type { MossStore } from '../../moss-store.js';
import { placeLabel } from '../../safety/elements/reason-label.js';
import '../../safety/elements/safety-reports.js';
import { parseWords } from '../../safety/word-filter.js';
import { hubStyles, mossStyles } from '../../shared-styles.js';

/** The words that I filter, whom I blocked, and reports. */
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
                    <span class="game-card-note">${placeLabel(place)}</span></span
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

  render() {
    return html`${this.renderFilter()} ${this.renderBlocked()} <safety-reports></safety-reports>`;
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
      .text {
        display: flex;
        flex-direction: column;
        flex: 1;
        min-width: 0;
        gap: 2px;
        font-size: 14px;
        overflow-wrap: anywhere;
      }
    `,
  ];
}
