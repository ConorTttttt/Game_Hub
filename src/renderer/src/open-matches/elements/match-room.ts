import { consume } from '@lit/context';
import { localized, msg, str } from '@lit/localize';
import { StoreSubscriber } from '@holochain-open-dev/stores';
import { notifyError } from '@holochain-open-dev/elements';
import { css, html, LitElement, nothing, type TemplateResult } from 'lit';
import { customElement } from 'lit/decorators.js';

import '@shoelace-style/shoelace/dist/components/spinner/spinner.js';

import { mossStoreContext } from '../../context.js';
import type { MossStore } from '../../moss-store.js';
import { hubStyles, mossStyles } from '../../shared-styles.js';
import { MATCH_MODES, type MatchMode } from '../modes.js';
import type { HostingState, JoiningState } from '../open-matches.js';
import './match-invites.js';
import { modeTitle } from './mode-labels.js';

/** Where I wait for my match to begin, my own or one that I join. */
@localized()
@customElement('match-room')
export class MatchRoom extends LitElement {
  @consume({ context: mossStoreContext, subscribe: true })
  private _mossStore!: MossStore;

  private _state = new StoreSubscriber(
    this,
    () => this._mossStore.openMatches.state,
    () => [this._mossStore],
  );

  private _games = new StoreSubscriber(
    this,
    () => this._mossStore.storeGames,
    () => [this._mossStore],
  );

  private _mask = new StoreSubscriber(
    this,
    () => this._mossStore.safety.mask,
    () => [this._mossStore],
  );

  private async run(action: () => Promise<void>) {
    try {
      await action();
    } catch (e) {
      console.error('[open matches]', e);
      notifyError(msg('That did not work. Try again in a moment.'));
    }
  }

  private renderRoom(
    { game, mode }: { game: string; mode: MatchMode },
    status: string,
    waiting: boolean,
    content: unknown,
  ) {
    const info = this._games.value[game]?.toolInfoAndVersions;
    return html`
      <section class="hub-card">
        <header>
          <img src=${info?.icon ?? nothing} alt="" />
          <div class="text">
            <h2 class="hub-heading">${modeTitle(mode)}</h2>
            <span class="game-card-note">${info?.title}</span>
          </div>
        </header>
        <p role="status">${waiting ? html`<sl-spinner></sl-spinner>` : nothing}${status}</p>
        ${content}
      </section>
    `;
  }

  private renderPlace(name: string, note: string, action: TemplateResult | typeof nothing) {
    return html`<li>
      <strong>${name}</strong><span class="game-card-note">${note}</span>${action}
    </li>`;
  }

  private renderEmptyPlaces(taken: number, mode: MatchMode) {
    return Array.from(
      { length: Math.max(0, MATCH_MODES[mode].most - taken) },
      () => html`<li class="open">${msg('Open place')}</li>`,
    );
  }

  private renderHosting(hosting: HostingState) {
    const { openMatches } = this._mossStore;
    const { guests, asking, mode, canStart, listed } = hosting;
    const full = guests.length + 1 >= MATCH_MODES[mode].most;
    const status = full
      ? msg('Everybody is here. The match starts as soon as the game is ready for all.')
      : canStart
        ? msg('You can start now, or wait for more players.')
        : listed
          ? msg('Your match is on the list. It starts by itself when it is full.')
          : msg(
              'Only players whom you invite see your match. It starts by itself when it is full.',
            );
    return this.renderRoom(
      hosting,
      status,
      !canStart,
      html`
        <ol>
          ${this.renderPlace(msg('You'), msg('Host'), nothing)}
          ${guests.map(({ agent, nickname, ready }) =>
            this.renderPlace(
              this._mask.value(nickname),
              ready ? msg('Ready') : msg('Getting the game ready'),
              html`<button
                class="hub-outline-button"
                aria-label=${msg(str`Remove ${this._mask.value(nickname)}`)}
                @click=${() => this.run(() => openMatches.decline(agent))}
              >
                ${msg('Remove')}
              </button>`,
            ),
          )}
          ${this.renderEmptyPlaces(guests.length + 1, mode)}
        </ol>
        ${asking.length > 0
          ? html`<h3 class="hub-heading">${msg('Want to join')}</h3>
              <ul>
                ${asking.map(
                  ({ agent, nickname }) =>
                    html`<li>
                      <strong>${this._mask.value(nickname)}</strong>
                      <button
                        class="moss-button-play"
                        aria-label=${msg(str`Let ${this._mask.value(nickname)} in`)}
                        ?disabled=${full}
                        @click=${() => this.run(() => openMatches.accept(agent))}
                      >
                        ${msg('Let in')}
                      </button>
                      <button
                        class="hub-outline-button"
                        aria-label=${msg(str`Turn ${this._mask.value(nickname)} down`)}
                        @click=${() => this.run(() => openMatches.decline(agent))}
                      >
                        ${msg('Not this time')}
                      </button>
                    </li>`,
                )}
              </ul>`
          : nothing}
        ${full ? nothing : html`<match-invites></match-invites>`}
        <footer>
          ${canStart
            ? html`<button
                class="moss-button-play"
                @click=${() => this.run(() => openMatches.start())}
              >
                ${msg('Start now')}
              </button>`
            : nothing}
          <button class="hub-outline-button" @click=${() => this.run(() => openMatches.leave())}>
            ${msg('Close match')}
          </button>
        </footer>
      `,
    );
  }

  private joiningStatus({ status, reason, match }: JoiningState): string {
    const host = this._mask.value(match.nickname);
    switch (status) {
      case 'asking':
        return msg(str`Asking ${host} for a place`);
      case 'waiting':
        return msg(str`${host} decides who joins. Waiting for an answer.`);
      case 'seated':
        return msg('You have a place. The match starts when everybody is ready.');
      case 'over':
        switch (reason) {
          case 'full':
            return msg('Somebody else got the last place.');
          case 'declined':
            return msg(str`${host} did not let you in this time.`);
          case 'version':
            return msg(
              'The two of you have different versions of the game. Restart Game Hub to get the newest one.',
            );
          case 'failed':
            return msg('The match could not be set up.');
          case 'no-answer':
            return msg(str`${host} does not answer.`);
          default:
            return msg('This match is no longer open.');
        }
    }
  }

  private renderJoining(joining: JoiningState) {
    const { match, status, names } = joining;
    const over = status === 'over';
    // Until the host tells who is there, only the host is known.
    const players = names.length > 0 ? names : [match.nickname];
    return this.renderRoom(
      match,
      this.joiningStatus(joining),
      !over,
      html`
        ${status === 'seated'
          ? html`<ol>
              ${players.map((name, i) =>
                this.renderPlace(this._mask.value(name), i === 0 ? msg('Host') : '', nothing),
              )}
              ${this.renderEmptyPlaces(players.length, match.mode)}
            </ol>`
          : nothing}
        <footer>
          <button
            class="hub-outline-button"
            @click=${() => this.run(() => this._mossStore.openMatches.leave())}
          >
            ${over ? msg('Back to the list') : msg('Leave')}
          </button>
        </footer>
      `,
    );
  }

  render() {
    const { hosting, joining } = this._state.value;
    if (hosting) return this.renderHosting(hosting);
    return joining ? this.renderJoining(joining) : nothing;
  }

  static styles = [
    mossStyles,
    hubStyles,
    css`
      :host {
        display: block;
      }
      section {
        padding: 20px;
      }
      header,
      footer,
      li {
        display: flex;
        align-items: center;
        gap: 12px;
      }
      footer {
        flex-wrap: wrap;
        margin-top: 20px;
      }
      img {
        width: 52px;
        height: 52px;
        border-radius: 10px;
        object-fit: cover;
      }
      .text {
        display: flex;
        flex-direction: column;
        gap: 2px;
      }
      p {
        display: flex;
        align-items: center;
        gap: 10px;
        margin: 16px 0;
        font-size: 14px;
      }
      ol,
      ul {
        display: flex;
        flex-direction: column;
        gap: 8px;
        list-style: none;
        margin: 0;
        padding: 0;
      }
      h3.hub-heading {
        margin: 20px 0 8px;
        font-size: 14px;
      }
      li {
        box-sizing: border-box;
        min-height: 48px;
        padding: 6px 12px;
        border: 1px solid var(--moss-color-border);
        border-radius: 10px;
        font-size: 14px;
      }
      li strong {
        flex: 1;
        min-width: 0;
        overflow-wrap: anywhere;
      }
      li .moss-button-play {
        height: 34px;
      }
      .open {
        border-style: dashed;
        color: var(--moss-color-text-muted);
      }
    `,
  ];
}
