import { consume } from '@lit/context';
import { localized, msg, str } from '@lit/localize';
import { StoreSubscriber } from '@holochain-open-dev/stores';
import { css, html, LitElement, nothing, type PropertyValues } from 'lit';
import { customElement, query, state } from 'lit/decorators.js';

import '@shoelace-style/shoelace/dist/components/spinner/spinner.js';

import { mossStoreContext } from '../../context.js';
import type { MossStore } from '../../moss-store.js';
import { hubStyles, mossStyles } from '../../shared-styles.js';

/** What Salvo's practice page and this page say to each other. */
const PRACTICE = 'salvo-practice';

const colorScheme = () =>
  document.documentElement.dataset.mossColorScheme === 'dark' ? 'dark' : 'light';

/** The queue: how the search goes, and a game against the computer in the meantime. */
@localized()
@customElement('play-now-waiting')
export class PlayNowWaiting extends LitElement {
  @consume({ context: mossStoreContext, subscribe: true })
  private _mossStore!: MossStore;

  private _quickMatch = new StoreSubscriber(
    this,
    () => this._mossStore.quickMatch.state,
    () => [this._mossStore],
  );

  private _games = new StoreSubscriber(
    this,
    () => this._mossStore.storeGames,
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

  @query('iframe')
  private _practice: HTMLIFrameElement | null | undefined;

  /** Whether the practice game is open. The player can close it and open it again. */
  @state()
  private _practising = true;

  /** The pairing of which the practice game was told. */
  private _told: string | undefined;

  private _schemeObserver = new MutationObserver(() => this.sendScheme());

  private _clock: ReturnType<typeof setInterval> | undefined;

  connectedCallback() {
    super.connectedCallback();
    window.addEventListener('message', this._messageListener);
    this._schemeObserver.observe(document.documentElement, {
      attributeFilter: ['data-moss-color-scheme'],
    });
    this._clock = setInterval(() => this.requestUpdate(), 1000);
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    window.removeEventListener('message', this._messageListener);
    this._schemeObserver.disconnect();
    clearInterval(this._clock);
  }

  private _messageListener = ({ source, data }: MessageEvent) => {
    if (!this._practice || source !== this._practice.contentWindow) return;
    const { type, event } = (data ?? {}) as { type?: unknown; event?: unknown };
    if (type !== PRACTICE) return;
    if (event === 'ready') {
      this.sendScheme();
      this._told = undefined;
      this.tellPractice();
    }
    if (event === 'exit') this._practising = false;
  };

  private post(message: Record<string, unknown>) {
    // The page runs without an origin of its own, so there is none to name here.
    this._practice?.contentWindow?.postMessage({ type: PRACTICE, ...message }, '*');
  }

  private sendScheme() {
    this.post({ event: 'theme', theme: colorScheme() });
  }

  private tellPractice() {
    const { pairing } = this._quickMatch.value;
    if (pairing?.id === this._told) return;
    this._told = pairing?.id;
    if (!pairing) return;
    this.post({ event: 'match-found', opponent: this._mask.value(pairing.opponent.nickname) });
  }

  updated(changed: PropertyValues) {
    super.updated(changed);
    this.tellPractice();
  }

  private waited(since: number): string {
    const seconds = Math.max(0, Math.floor((Date.now() - since) / 1000));
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  }

  private renderStatus(title: string) {
    const { pairing, problem, searching } = this._quickMatch.value;
    if (pairing) {
      const name = this._mask.value(pairing.opponent.nickname);
      return html`
        <strong>${msg(str`Found ${name}. Your match is being set up.`)}</strong>
        <span class="game-card-note"
          >${msg('The first party on a computer takes a few minutes to prepare.')}</span
        >
      `;
    }
    const others = this._lobby.value.online.length;
    return html`
      <strong
        >${msg(str`Looking for an opponent for ${title}`)}
        <span class="clock">${this.waited(searching?.since ?? Date.now())}</span></strong
      >
      <span class="game-card-note"
        >${problem === 'opponent-gone'
          ? msg('The last opponent did not make it, so the search goes on.')
          : problem === 'setup-failed'
            ? msg('The last match could not be set up, so the search goes on.')
            : msg(str`Other players online: ${others}`)}
        · ${msg('The match starts by itself, also when you look at another page.')}</span
      >
    `;
  }

  render() {
    const { searching } = this._quickMatch.value;
    if (!searching) return nothing;
    const title = this._games.value[searching.game]?.toolInfoAndVersions.title ?? '';
    return html`
      <div class="hub-card status" role="status">
        <sl-spinner></sl-spinner>
        <div class="text">${this.renderStatus(title)}</div>
        ${this._practising
          ? nothing
          : html`<button class="hub-outline-button" @click=${() => (this._practising = true)}>
              ${msg('Practise against the computer')}
            </button>`}
        <button
          class="hub-outline-button"
          @click=${() => void this._mossStore.quickMatch.cancelSearch()}
        >
          ${msg('Stop looking')}
        </button>
      </div>
      ${this._practising
        ? html`<iframe
            title=${msg('Practise against the computer')}
            src="practice/salvo.html"
            sandbox="allow-scripts"
          ></iframe>`
        : nothing}
    `;
  }

  static styles = [
    mossStyles,
    hubStyles,
    css`
      :host {
        display: flex;
        flex-direction: column;
        gap: 16px;
        box-sizing: border-box;
        height: 100%;
        padding: 16px 24px 24px;
      }
      .status {
        display: flex;
        align-items: center;
        gap: 14px;
        padding: 14px 18px;
        border-color: var(--moss-color-accent);
      }
      .text {
        display: flex;
        flex-direction: column;
        flex: 1;
        min-width: 0;
        gap: 2px;
        font-size: 15px;
        overflow-wrap: anywhere;
      }
      .clock {
        font-variant-numeric: tabular-nums;
        color: var(--moss-color-text-muted);
      }
      iframe {
        flex: 1;
        min-height: 0;
        border: 1px solid var(--moss-color-border);
        border-radius: 16px;
      }
    `,
  ];
}
