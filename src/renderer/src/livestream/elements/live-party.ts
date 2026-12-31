import { consume } from '@lit/context';
import { css, html, LitElement } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { localized, msg, str } from '@lit/localize';
import { readable, StoreSubscriber, type AsyncReadable } from '@holochain-open-dev/stores';
import { notifyError, wrapPathInSvg } from '@holochain-open-dev/elements';
import { decodeHashFromBase64, encodeHashToBase64, type AgentPubKeyB64 } from '@holochain/client';
import { mdiBroadcast, mdiEyeOutline, mdiStop } from '@mdi/js';
import type { AppletHash } from '@theweave/api';

import '@shoelace-style/shoelace/dist/components/icon/icon.js';
import '@shoelace-style/shoelace/dist/components/tooltip/tooltip.js';

import type { AppletStore } from '../../applets/applet-store.js';
import { toolNameFromStatus } from '../../applets/tool-name.js';
import { mossStoreContext } from '../../context.js';
import { groupStoreContext } from '../../groups/context.js';
import type { GroupStore } from '../../groups/group-store.js';
import type { MossStore } from '../../moss-store.js';
import { hubStyles, mossStyles } from '../../shared-styles.js';
import '../../self/profile/profile-detail.js';
import { canLivestream } from '../create-livestream-store.js';
import { MAX_VIEWERS, type LiveStream } from '../livestream-store.js';

const NO_APPLET: AsyncReadable<AppletStore> = readable({ status: 'pending' });

/** Who of the party is live, and the way to watch them or to go live. */
@localized()
@customElement('live-party')
export class LiveParty extends LitElement {
  @consume({ context: mossStoreContext, subscribe: true })
  private _mossStore!: MossStore;

  @consume({ context: groupStoreContext, subscribe: true })
  private _groupStore!: GroupStore;

  @property({ type: Boolean })
  collapsed = false;

  /** The game that is open. */
  @property({ attribute: false })
  selectedAppletHash: AppletHash | undefined;

  @state()
  private _available = false;

  @state()
  private _starting = false;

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

  private _toolMetaData = new StoreSubscriber(
    this,
    () => this._groupStore.groupAppletsMetaData,
    () => [this._groupStore],
  );

  private _applet = new StoreSubscriber(
    this,
    () =>
      (this.selectedAppletHash && this._mossStore.appletStores.get(this.selectedAppletHash)) ??
      NO_APPLET,
    () => [this._mossStore, this.selectedAppletHash],
  );

  firstUpdated() {
    canLivestream()
      .then((available) => (this._available = available))
      .catch((e) => console.warn('[livestream] Asking for the service failed', e));
  }

  private get group() {
    return encodeHashToBase64(this._groupStore.groupDnaHash);
  }

  private async goLive(game: string) {
    this._starting = true;
    try {
      await this._mossStore.livestreams.goLive(
        this.group,
        encodeHashToBase64(this.selectedAppletHash!),
        game,
      );
    } catch (e) {
      console.error('Failed to go live:', e);
      notifyError(msg('The livestream could not start.'));
    } finally {
      this._starting = false;
    }
  }

  private watch(agent: AgentPubKeyB64) {
    this._mossStore.livestreams.watch(this.group, agent).catch((e) => {
      console.error('Failed to watch:', e);
      notifyError(msg('The livestream could not be opened.'));
    });
  }

  private get gameName(): string | undefined {
    const applet = this._applet.value;
    if (!this.selectedAppletHash || applet?.status !== 'complete') return undefined;
    return toolNameFromStatus(
      this._toolMetaData.value,
      encodeHashToBase64(this.selectedAppletHash),
      applet.value.applet,
    );
  }

  private renderMine() {
    const { mine } = this._live.value;
    if (mine?.group === this.group) {
      return html`
        <div class="mine" role="status">
          <div class="live-title">
            <span class="dot"></span>
            <span>${msg(str`You are live: ${mine.game}`)}</span>
          </div>
          <div class="hint">
            ${mine.viewers.length === 0 ? msg('Nobody is watching yet.') : msg('Watching:')}
          </div>
          ${mine.viewers.map(
            ({ agent }) =>
              html`<profile-detail-moss
                no-additional-fields
                .agentPubKey=${decodeHashFromBase64(agent)}
              ></profile-detail-moss>`,
          )}
          <button
            class="hub-outline-button wide"
            @click=${() => this._mossStore.livestreams.stopLive()}
          >
            <sl-icon .src=${wrapPathInSvg(mdiStop)}></sl-icon>${msg('Stop livestream')}
          </button>
        </div>
      `;
    }
    const game = this.gameName;
    if (!game || mine) return html``;
    return html`
      <button
        class="hub-outline-button wide"
        ?disabled=${this._starting}
        @click=${() => this.goLive(game)}
      >
        <sl-icon .src=${wrapPathInSvg(mdiBroadcast)}></sl-icon>${msg(str`Go live: ${game}`)}
      </button>
      <div class="hint">
        ${msg('Your party can watch this game, but not your chats or other windows.')}
      </div>
    `;
  }

  private renderStream({ agent, game, full }: LiveStream) {
    const { watching } = this._live.value;
    const isWatched = watching?.from.agent === agent && watching.phase !== 'ended';
    return html`
      <div class="stream">
        <profile-detail-moss
          no-additional-fields
          .agentPubKey=${decodeHashFromBase64(agent)}
        ></profile-detail-moss>
        <div class="live-title">
          <span class="dot"></span>
          <span>${msg(str`Live: ${this._mask.value(game)}`)}</span>
        </div>
        <button
          class="hub-outline-button wide"
          ?disabled=${isWatched || full}
          @click=${() => this.watch(agent)}
        >
          <sl-icon .src=${wrapPathInSvg(mdiEyeOutline)}></sl-icon>
          ${isWatched
            ? msg('Watching')
            : full
              ? msg(str`Full (${MAX_VIEWERS} viewers)`)
              : msg('Watch')}
        </button>
      </div>
    `;
  }

  private renderCollapsed(streams: LiveStream[]) {
    return streams.map(({ agent, game, full }) => {
      const label = full
        ? msg(str`Full (${MAX_VIEWERS} viewers)`)
        : msg(str`Watch ${this._mask.value(game)}`);
      return html`
        <sl-tooltip .content=${label} placement="right" hoist>
          <button
            class="collapsed-button"
            aria-label=${label}
            ?disabled=${full}
            @click=${() => this.watch(agent)}
          >
            <sl-icon .src=${wrapPathInSvg(mdiBroadcast)}></sl-icon>
          </button>
        </sl-tooltip>
      `;
    });
  }

  render() {
    if (!this._available) return html``;
    const streams = (this._live.value.streams[this.group] ?? []).filter(
      ({ agent }) => !this._groupStore.isAgentHidden(agent),
    );
    if (this.collapsed) return this.renderCollapsed(streams);
    const { mine } = this._live.value;
    if (streams.length === 0 && mine?.group !== this.group && (!this.gameName || mine)) {
      return html``;
    }
    return html`
      <div class="hub-section-title">${msg('Livestreams')}</div>
      ${streams.map((s) => this.renderStream(s))} ${this.renderMine()}
    `;
  }

  static styles = [
    mossStyles,
    hubStyles,
    css`
      :host {
        display: block;
        color: var(--moss-color-text);
        font-size: 14px;
      }

      .mine,
      .stream {
        padding: 3px 3px 8px;
      }

      .live-title {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 3px 5px;
        overflow-wrap: anywhere;
      }

      .dot {
        flex: none;
        width: 8px;
        height: 8px;
        border-radius: 50%;
        background: var(--moss-color-danger);
      }

      .wide {
        justify-content: center;
        width: 100%;
        margin-top: 4px;
      }

      .wide sl-icon {
        font-size: 16px;
        color: var(--moss-color-accent);
      }

      .wide:disabled {
        opacity: 0.5;
        cursor: default;
      }

      .hint {
        font-size: 11px;
        opacity: 0.7;
        padding: 3px 5px;
      }

      .collapsed-button {
        all: unset;
        display: flex;
        align-items: center;
        justify-content: center;
        width: 35px;
        height: 35px;
        border-radius: 12px;
        font-size: 20px;
        cursor: pointer;
        color: var(--moss-color-danger);
      }

      .collapsed-button:disabled {
        opacity: 0.5;
        cursor: default;
      }

      .collapsed-button:focus-visible {
        outline: 2px solid var(--moss-color-accent);
      }
    `,
  ];
}
