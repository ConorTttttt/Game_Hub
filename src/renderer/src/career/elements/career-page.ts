import { consume } from '@lit/context';
import { localized, msg, str } from '@lit/localize';
import { StoreSubscriber } from '@holochain-open-dev/stores';
import { notifyError } from '@holochain-open-dev/elements';
import { css, html, LitElement, nothing } from 'lit';
import { customElement, state } from 'lit/decorators.js';

import '@shoelace-style/shoelace/dist/components/spinner/spinner.js';

import { mossStoreContext } from '../../context.js';
import type { MossStore } from '../../moss-store.js';
import { hubStyles, mossStyles } from '../../shared-styles.js';
import { EMPTY_RECORD } from '../career-record.js';
import type { CareerState } from '../career-store.js';
import type { Contender } from '../leaderboard.js';
import './career-details.js';
import './career-leaderboard.js';
import './career-matches.js';

/** A player of a leaderboard, by their key in the lobby. */
type Known = { agent: string; nickname: string };

/** My career in Ironhold, and how I compare to my friends and my clan. */
@localized()
@customElement('career-page')
export class CareerPage extends LitElement {
  @consume({ context: mossStoreContext, subscribe: true })
  private _mossStore!: MossStore;

  private _career = new StoreSubscriber(
    this,
    () => this._mossStore.career.state,
    () => [this._mossStore],
  );

  private _lobby = new StoreSubscriber(
    this,
    () => this._mossStore.lobby.state,
    () => [this._mossStore],
  );

  private _clans = new StoreSubscriber(
    this,
    () => this._mossStore.clans.state,
    () => [this._mossStore],
  );

  private _mask = new StoreSubscriber(
    this,
    () => this._mossStore.safety.mask,
    () => [this._mossStore],
  );

  @state()
  private _table: 'friends' | 'clan' = 'friends';

  /** The player whose career is open. Undefined: mine. */
  @state()
  private _selected: string | undefined;

  @state()
  private _addressHidden = false;

  private _stopWatching: (() => void) | undefined;

  connectedCallback() {
    super.connectedCallback();
    this._stopWatching = this._mossStore.career.watch();
    window.electronAPI
      .getHideAddress()
      .then(({ saved, lobbyRunning }) => (this._addressHidden = saved && lobbyRunning))
      .catch((e) => console.warn('[career]', e));
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    this._stopWatching?.();
  }

  private async run(action: () => Promise<void>) {
    try {
      await action();
    } catch (e) {
      console.error('[career]', e);
      notifyError(msg('That did not work. Try again in a moment.'));
    }
  }

  private get friends(): Known[] {
    const { friends, blocked } = this._lobby.value.settings;
    return friends
      .filter((f) => f.state === 'friends' && !blocked.includes(f.agent))
      .map(({ agent, nickname }) => ({ agent, nickname: this._mask.value(nickname) }));
  }

  private get mates(): Known[] {
    const { clan, settings } = this._clans.value;
    const { blocked } = this._lobby.value.settings;
    return (clan?.members ?? [])
      .filter((m) => m.agent !== settings.mine?.member && !blocked.includes(m.lobbyKey))
      .map((m) => ({ agent: m.lobbyKey, nickname: this._mask.value(m.nickname) }));
  }

  private renderIntro({ status }: CareerState) {
    const connecting = status === 'connecting';
    return html`
      <section class="hub-card intro">
        <h2 class="hub-heading">${msg('Your career in Operation Ironhold')}</h2>
        <p>
          ${msg(
            'See your wins, kills and favourite guns, and compare them with your friends and your clan. A match counts once every player in it has signed the result.',
          )}
        </p>
        <ul>
          <li>
            ${msg(
              'Results are stored on the computers of all players who take part. They cannot be deleted afterwards.',
            )}
          </li>
          <li>
            ${msg(
              'They do not contain your name, only a key. Friends and clan members are told which key is yours, unless you switch that off.',
            )}
          </li>
          <li>${msg('The players of a match that counts also learn which key is yours.')}</li>
          ${this._addressHidden
            ? nothing
            : html`<li>${msg('Players who take part can find out each other’s IP address.')}</li>`}
        </ul>
        <button
          class="moss-button-play"
          ?disabled=${connecting}
          @click=${() => this.run(() => this._mossStore.career.turnOn())}
        >
          ${connecting ? html`<sl-spinner></sl-spinner>` : nothing}${msg('Start my career')}
        </button>
        ${status === 'failed'
          ? html`<p class="problem" role="alert">${msg('The results could not be opened.')}</p>`
          : nothing}
      </section>
    `;
  }

  private renderOpen({ cutShort, disputed, unconfirmed, missingReports }: typeof EMPTY_RECORD) {
    const left = [
      unconfirmed > 0 && msg(str`${unconfirmed} waiting for a player to confirm`),
      missingReports > 0 && msg(str`${missingReports} of them waiting for you`),
      disputed > 0 && msg(str`${disputed} with different results`),
      cutShort > 0 && msg(str`${cutShort} cut short`),
    ].filter((s): s is string => !!s);
    return left.length > 0
      ? html`<p class="game-card-note">${msg(str`Not counted: ${left.join(', ')}`)}</p>`
      : nothing;
  }

  private renderTable(state: CareerState) {
    const { clan, settings: clanSettings } = this._clans.value;
    const inClan = !!clanSettings.mine;
    const table = inClan ? this._table : 'friends';
    const players = table === 'clan' ? this.mates : this.friends;
    const keys = state.settings.players;
    const names = (wanted: null | undefined) =>
      players.filter((p) => keys[p.agent] === wanted).map((p) => p.nickname);
    const contenders: Contender[] = [
      {
        agent: '',
        nickname: this._mask.value(this._lobby.value.settings.nickname) || msg('You'),
        me: true,
        record: state.mine ?? EMPTY_RECORD,
      },
      ...players
        .filter((p) => keys[p.agent])
        .map((p) => ({ ...p, me: false, record: state.records[p.agent] ?? EMPTY_RECORD })),
    ];
    return html`
      <div class="table-head">
        <h2 class="hub-heading">${msg('Leaderboard')}</h2>
        ${inClan
          ? html`<div class="choices" role="group" aria-label=${msg('Leaderboard')}>
              ${this.renderChoice('friends', msg('Friends'), table)}
              ${this.renderChoice(
                'clan',
                clan?.info ? this._mask.value(clan.info.name) : msg('Clan'),
                table,
              )}
            </div>`
          : nothing}
      </div>
      <career-leaderboard
        .contenders=${contenders}
        .waitingFor=${names(undefined)}
        .notShown=${names(null)}
        @career-selected=${(e: CustomEvent<string>) => (this._selected = e.detail || undefined)}
      ></career-leaderboard>
      ${players.length === 0
        ? html`<p class="game-card-note">
            ${table === 'clan'
              ? msg('You are the only member of your clan so far.')
              : msg('Add friends under Friends to compare your careers.')}
          </p>`
        : nothing}
    `;
  }

  private renderChoice(table: 'friends' | 'clan', label: string, current: string) {
    return html`<button
      class="hub-pill ${table === current ? 'selected' : ''}"
      aria-pressed=${table === current ? 'true' : 'false'}
      @click=${() => (this._table = table)}
    >
      ${label}
    </button>`;
  }

  private renderSelected(state: CareerState, { agent, nickname }: Known) {
    return html`
      <div class="table-head">
        <h2 class="hub-heading">${msg(str`Career of ${nickname}`)}</h2>
        <button class="hub-outline-button" @click=${() => (this._selected = undefined)}>
          ${msg('Back to my career')}
        </button>
      </div>
      <career-details .record=${state.records[agent]}></career-details>
    `;
  }

  private renderMine({ mine }: CareerState) {
    if (!mine) return html`<sl-spinner></sl-spinner>`;
    return html`
      <h2 class="hub-heading">${msg('My career')}</h2>
      <career-details .record=${mine}></career-details>
      ${this.renderOpen(mine)}
    `;
  }

  private renderMatches({ matches, settings }: CareerState) {
    const names = new Map(
      [...this.mates, ...this.friends].flatMap(({ agent, nickname }) => {
        const key = settings.players[agent];
        return key ? [[key, nickname] as const] : [];
      }),
    );
    return html`
      <h2 class="hub-heading">${msg('Latest matches')}</h2>
      ${matches.length > 0
        ? html`<career-matches .latest=${matches} .names=${names}></career-matches>`
        : html`<p class="hub-card empty">
            ${msg(
              'No matches yet. Matches of Operation Ironhold against other players appear here.',
            )}
          </p>`}
    `;
  }

  private renderSettings({ settings }: CareerState) {
    const { career } = this._mossStore;
    return html`
      <footer>
        <label>
          <input
            type="checkbox"
            .checked=${settings.show}
            @change=${(e: Event) =>
              this.run(() => career.setShow((e.target as HTMLInputElement).checked))}
          />
          <span
            >${msg('Show my career to friends and clan members')}
            <span class="game-card-note"
              >${msg(
                'If you switch this off, you leave their leaderboards when you are next online together.',
              )}</span
            ></span
          >
        </label>
        <button class="hub-outline-button" @click=${() => this.run(() => career.turnOff())}>
          ${msg('Pause my career')}
        </button>
      </footer>
      <p class="game-card-note">
        ${msg(
          'Signatures show that all players agreed on a result, not that it was played fairly. The guns are what each player’s own game reports.',
        )}
      </p>
    `;
  }

  render() {
    const state = this._career.value;
    if (state.status !== 'on') return this.renderIntro(state);
    // Somebody may leave the clan or hide their career while I look at it.
    const selected =
      this._selected !== undefined && state.records[this._selected]
        ? [...this.friends, ...this.mates].find((p) => p.agent === this._selected)
        : undefined;
    return html`
      ${selected ? this.renderSelected(state, selected) : this.renderMine(state)}
      ${this.renderTable(state)} ${selected || !state.mine ? nothing : this.renderMatches(state)}
      ${this.renderSettings(state)}
    `;
  }

  static styles = [
    mossStyles,
    hubStyles,
    css`
      :host {
        display: block;
        max-width: 860px;
        margin: 0 auto;
        padding: 24px;
        color: var(--moss-color-text);
      }
      .hub-heading {
        margin: 32px 0 12px;
      }
      :host > .hub-heading:first-child,
      .intro .hub-heading,
      .table-head .hub-heading {
        margin-top: 0;
      }
      .table-head {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 12px;
        margin: 32px 0 12px;
      }
      .table-head:first-child {
        margin-top: 0;
      }
      .table-head .hub-heading {
        flex: 1;
        margin-bottom: 0;
      }
      .choices {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
      }
      .intro {
        max-width: 560px;
        margin: 40px auto;
        padding: 32px;
      }
      .intro p,
      .intro ul {
        margin: 12px 0 20px;
        font-size: 14px;
        line-height: 1.5;
        color: var(--moss-color-text-muted);
      }
      .intro ul {
        padding-left: 20px;
      }
      .intro li {
        margin-bottom: 6px;
      }
      .intro .problem {
        margin: 12px 0 0;
        color: var(--moss-color-danger);
      }
      .empty {
        margin: 0;
        padding: 28px 24px;
        text-align: center;
        font-size: 14px;
        color: var(--moss-color-text-muted);
      }
      footer {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 20px;
        margin-top: 32px;
      }
      label {
        display: flex;
        align-items: flex-start;
        gap: 10px;
        font-size: 14px;
        cursor: pointer;
      }
      label .game-card-note {
        display: block;
      }
      input {
        accent-color: var(--moss-color-accent);
      }
      p.game-card-note {
        margin: 12px 4px 0;
        line-height: 1.5;
      }
    `,
  ];
}
