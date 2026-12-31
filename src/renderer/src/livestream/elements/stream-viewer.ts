import { consume } from '@lit/context';
import { css, html, LitElement } from 'lit';
import { customElement, query, state } from 'lit/decorators.js';
import { localized, msg, str } from '@lit/localize';
import { StoreSubscriber } from '@holochain-open-dev/stores';
import { wrapPathInSvg } from '@holochain-open-dev/elements';
import { decodeHashFromBase64 } from '@holochain/client';
import { mdiArrowCollapse, mdiArrowExpand, mdiClose } from '@mdi/js';

import '@shoelace-style/shoelace/dist/components/icon/icon.js';
import '@shoelace-style/shoelace/dist/components/tooltip/tooltip.js';

import { mossStoreContext } from '../../context.js';
import type { MossStore } from '../../moss-store.js';
import { mossStyles } from '../../shared-styles.js';
import type { LivestreamState, WatchEnding } from '../livestream-store.js';

type Watching = NonNullable<LivestreamState['watching']>;

/** The stream that I watch, above every view, so that I can play or chat meanwhile. */
@localized()
@customElement('stream-viewer')
export class StreamViewer extends LitElement {
  @consume({ context: mossStoreContext, subscribe: true })
  private _mossStore!: MossStore;

  private _live = new StoreSubscriber(
    this,
    () => this._mossStore.livestreams.state,
    () => [this._mossStore],
  );

  private _mask = new StoreSubscriber(
    this,
    () => this._mossStore.safety.mask,
    () => [this._mossStore],
  );

  @query('canvas')
  private _screen!: HTMLCanvasElement | null;

  @state()
  private _large = false;

  @state()
  private _streamer = '';

  /** The stream whose streamer's name is shown or being read. */
  private _namedStream = '';

  updated() {
    this._mossStore.livestreams.player?.showOn(this._screen ?? undefined);
    const watching = this._live.value?.watching;
    if (watching && watching.from.stream !== this._namedStream) void this.readName(watching);
  }

  private async readName({ group, from }: Watching) {
    this._namedStream = from.stream;
    this._streamer = '';
    const groupStore = await this._mossStore.groupStore(decodeHashFromBase64(group));
    const profile = await groupStore?.profilesStore.client
      .getAgentProfile(decodeHashFromBase64(from.agent))
      .catch(() => undefined);
    if (this._namedStream === from.stream) this._streamer = profile?.entry.nickname ?? '';
  }

  private endingText(ending: WatchEnding | undefined): string {
    switch (ending) {
      case 'full':
        return msg('This livestream is full. Try again later.');
      case 'no-answer':
        return msg('The streamer did not answer.');
      case 'lost':
        return msg('The connection to the livestream ended.');
      default:
        return msg('The livestream is over.');
    }
  }

  private renderButton(label: string, icon: string, onClick: () => void) {
    return html`
      <sl-tooltip .content=${label} hoist>
        <button aria-label=${label} @click=${onClick}>
          <sl-icon .src=${wrapPathInSvg(icon)}></sl-icon>
        </button>
      </sl-tooltip>
    `;
  }

  render() {
    const watching = this._live.value?.watching;
    if (!watching) return html``;
    const { phase, ending, from } = watching;
    const game = this._mask.value(from.game);
    const title = this._streamer
      ? msg(str`${this._mask.value(this._streamer)} is live: ${game}`)
      : msg(str`Live: ${game}`);
    return html`
      <section class="panel ${this._large ? 'large' : ''}" aria-label=${title}>
        <header>
          <span class="name">${title}</span>
          ${this.renderButton(
            this._large ? msg('Make smaller') : msg('Make larger'),
            this._large ? mdiArrowCollapse : mdiArrowExpand,
            () => (this._large = !this._large),
          )}
          ${this.renderButton(msg('Stop watching'), mdiClose, () =>
            this._mossStore.livestreams.stopWatching(),
          )}
        </header>
        <div class="screen">
          <canvas></canvas>
          ${phase === 'playing'
            ? ''
            : html`<div class="note" role="status">
                ${phase === 'ended' ? this.endingText(ending) : msg('Connecting...')}
              </div>`}
        </div>
      </section>
    `;
  }

  static styles = [
    mossStyles,
    css`
      .panel {
        position: fixed;
        right: 16px;
        bottom: 16px;
        z-index: 50;
        width: 480px;
        max-width: calc(100vw - 32px);
        border-radius: 12px;
        overflow: hidden;
        background: var(--moss-color-surface-raised);
        color: var(--moss-color-text);
        border: 1px solid color-mix(in srgb, var(--moss-color-text) 20%, transparent);
      }

      .large {
        width: min(1280px, calc(100vw - 120px), calc((100vh - 90px) * 16 / 9));
      }

      header {
        display: flex;
        align-items: center;
        gap: 4px;
        padding: 6px 8px 6px 12px;
        font-size: 14px;
      }

      .name {
        flex: 1;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }

      button {
        all: unset;
        display: flex;
        padding: 5px;
        border-radius: 8px;
        font-size: 18px;
        cursor: pointer;
      }

      button:hover {
        background: color-mix(in srgb, var(--moss-color-accent) 20%, transparent);
      }

      button:focus-visible {
        outline: 2px solid var(--moss-color-accent);
      }

      .screen {
        position: relative;
        aspect-ratio: 16 / 9;
      }

      canvas {
        display: block;
        width: 100%;
        height: 100%;
        object-fit: contain;
      }

      .note {
        position: absolute;
        inset: 0;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 16px;
        text-align: center;
        background: color-mix(in srgb, var(--moss-color-surface-raised) 80%, transparent);
      }
    `,
  ];
}
