import {
  AsyncReadable,
  AsyncStatus,
  joinAsync,
  pipe,
  sliceAndJoin,
  StoreSubscriber,
  toPromise,
} from '@holochain-open-dev/stores';
import { consume } from '@lit/context';
import { css, html, LitElement } from 'lit';
import { customElement, property, query, state } from 'lit/decorators.js';
import { localized, msg } from '@lit/localize';
import {
  type AgentPubKey,
  DnaHashB64,
  DnaModifiers,
  encodeHashToBase64,
  EntryHash,
} from '@holochain/client';

import '@holochain-open-dev/elements/dist/elements/display-error.js';
import '@holochain-open-dev/elements/dist/elements/holo-identicon.js';
import '@shoelace-style/shoelace/dist/components/skeleton/skeleton.js';
import '@shoelace-style/shoelace/dist/components/tooltip/tooltip.js';
import '@shoelace-style/shoelace/dist/components/button/button.js';

import { AppletHash, AppletId, GroupProfile } from '@theweave/api';
import { Applet } from '@theweave/group-client';
import { DistributionInfo } from '@theweave/moss-types';
import { repeat } from 'lit/directives/repeat.js';
import { mossStoreContext } from '../../context.js';
import { MossStore } from '../../moss-store.js';
import { groupStoreContext } from '../../groups/context.js';
import { GroupStore } from '../../groups/group-store.js';
import { amIPrivileged } from '../../groups/accountability-utils.js';
import { AppletStore } from '../../applets/applet-store.js';
import { toolNameFromStatus } from '../../applets/tool-name.js';
import { hubStyles, mossStyles } from '../../shared-styles.js';
import { wrapPathInSvg } from '@holochain-open-dev/elements';
import { mdiViewGridOutline } from '@mdi/js';

import { PersistedStore } from '../../persisted-store.js';

import '../../lobby/elements/party-friend-button.js';
import { openMemberSafetyDialog } from '../../safety/party-subject.js';
import '../../groups/elements/group-peers-status.js';
import './applet-sidebar-button.js';
import '../../applets/elements/applet-logo-raw.js';
import {
  chevronDoubleLeftIcon,
  chevronDoubleRightIcon,
  plusIcon,
  questionMarkInfoIcon,
  activateToolIcon,
  rebootIcon,
} from '../../ui/icons.js';
import { Profile } from '@holochain-open-dev/profiles';
import { EntryRecord, GetonlyMap } from '@holochain-open-dev/utils';
import { AgentAndTzOffset } from '../../groups/elements/group-peers-status.js';
import {
  localTimeFromUtcOffset,
  relativeTzOffsetString,
  UTCOffsetStringFromOffsetMinutes,
  safeSetInterval,
  SafeIntervalHandle,
} from '../../utils.js';
import { MossDialog } from '../../ui/moss-dialog.js';
import '../../groups/elements/settings/inactive-tools-dialog.js';
import '../../voice/elements/voice-party.js';
import '../../livestream/elements/live-party.js';
import { conductorErrorMessage } from '../../conductor-error-message.js';

// Sidebar for the applet instances of a group
@localized()
@customElement('group-area-sidebar')
export class GroupAppletsSidebar extends LitElement {
  @consume({ context: mossStoreContext, subscribe: true })
  private _mossStore!: MossStore;

  @consume({ context: groupStoreContext, subscribe: true })
  private _groupStore!: GroupStore;

  @property()
  selectedAppletHash?: AppletHash;

  @property()
  indicatedAppletHashes: AppletId[] = [];

  @state()
  dragged: AppletId | null = null;

  _peerStatusInterval: SafeIntervalHandle | undefined;

  _peersStatus = new StoreSubscriber(
    this,
    () => this._groupStore.peerStatuses(),
    () => [this._groupStore],
  );
  async firstUpdated() {
    // Broadcast peer status to applets periodically
    // Uses safeSetInterval to prevent call stacking
    this._peerStatusInterval = safeSetInterval({
      name: 'broadcastPeerStatus',
      fn: async () => {
        await this._groupStore.emitToGroupApplets({
          type: 'peer-status-update',
          payload: this._peersStatus.value ? this._peersStatus.value : {},
        });
      },
      intervalMs: 5000,
      runImmediately: false,
    });

    // const allGroupApplets = await this._groupStore.groupClient.getGroupApplets();
    await this._groupStore.groupDescription.reload();
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    if (this._peerStatusInterval) {
      this._peerStatusInterval.cancel();
      this._peerStatusInterval = undefined;
    }
  }

  @state()
  _selectedAgent: AgentAndTzOffset | undefined;

  groupProfile = new StoreSubscriber(
    this,
    () => {
      const store = joinAsync([
        this._groupStore.groupProfile,
        this._groupStore.modifiers,
      ]) as AsyncReadable<[GroupProfile | undefined, DnaModifiers]>;
      // (window as any).groupProfileStore = store;
      return store;
    },
    () => [this._groupStore, this._mossStore],
  );

  @query('#member-profile')
  _memberProfileDialog!: MossDialog;

  @query('inactive-tools-dialog')
  inactiveToolsDialog: any;

  private myAccountabilities = new StoreSubscriber(
    this,
    () => this._groupStore.myAccountabilities,
    () => [this._groupStore],
  );

  private _groupProfile = new StoreSubscriber(
    this,
    () => {
      const store = joinAsync([
        this._groupStore.groupProfile,
        this._groupStore.modifiers,
      ]) as AsyncReadable<[GroupProfile | undefined, DnaModifiers]>;
      // (window as any).groupProfileStore = store;
      return store;
    },
    () => [this._groupStore, this._mossStore],
  );

  private _groupMemberWithProfiles = new StoreSubscriber(
    this,
    () => this._groupStore?.allProfiles,
    () => [this._groupStore],
  );
  totalMembers() {
    switch (this._groupMemberWithProfiles.value?.status) {
      case 'complete':
        return this._groupMemberWithProfiles.value.value.size;
      default:
        return 1; // self
    }
  }
  private _onlinePeersCount = new StoreSubscriber(
    this,
    () => this._groupStore?.onlinePeersCount,
    () => [this._groupStore],
  );

  private _myProfile: StoreSubscriber<AsyncStatus<EntryRecord<Profile> | undefined>> =
    new StoreSubscriber(
      this,
      () => this._groupStore.profilesStore.myProfile,
      () => [this._groupStore],
    );

  // Foyer/group-level unread notification counts
  private _groupNotifications = new StoreSubscriber(
    this,
    () => this._groupStore.unreadGroupNotifications(),
    () => [this._groupStore],
  );

  private _toolMetaData = new StoreSubscriber(
    this,
    () => this._groupStore.groupAppletsMetaData,
    () => [this._groupStore],
  );

  private toolName(appletHash: AppletHash, applet: Applet): string {
    return toolNameFromStatus(this._toolMetaData.value, encodeHashToBase64(appletHash), applet);
  }

  // All the Applets that are running and part of this Group
  private _groupApplets = new StoreSubscriber(
    this,
    () =>
      this._groupStore
        ? (pipe(this._groupStore.allMyRunningApplets, (myRunningApplets) =>
            sliceAndJoin(this._mossStore.appletStores as GetonlyMap<any, any>, myRunningApplets),
          ) as AsyncReadable<ReadonlyMap<EntryHash, AppletStore>>)
        : (undefined as unknown as AsyncReadable<ReadonlyMap<EntryHash, AppletStore>>),
    () => [this._groupStore],
  );

  private _unjoinedApplets = new StoreSubscriber(
    this,
    () => this._groupStore.unjoinedApplets,
    () => [this._groupStore],
  );

  private _ignoredApplets = new StoreSubscriber(
    this,
    () => this._groupStore.ignoredApplets(),
    () => [this._groupStore],
  );

  // Applets I've installed locally but disabled (turned off) — shown as dimmed,
  // re-enableable entries in the sidebar.
  private _disabledApplets = new StoreSubscriber(
    this,
    () =>
      this._groupStore
        ? (pipe(this._groupStore.allMyDisabledApplets, (disabled) =>
            sliceAndJoin(this._mossStore.appletStores as GetonlyMap<any, any>, disabled),
          ) as AsyncReadable<ReadonlyMap<EntryHash, AppletStore>>)
        : (undefined as unknown as AsyncReadable<ReadonlyMap<EntryHash, AppletStore>>),
    () => [this._groupStore],
  );

  // Applets a peer registered in the group that I haven't joined yet, resolved
  // to their Applet entry plus a tool icon (from the curation list) — shown as
  // dimmed, activatable entries in the sidebar.
  private _activatableTools = new StoreSubscriber(
    this,
    () =>
      pipe(this._groupStore.unjoinedApplets, async (appletsAndKeys) =>
        Promise.all(
          Array.from(appletsAndKeys.keys()).map(async (appletHash) => {
            let applet: Applet | undefined;
            let iconSrc: string | undefined;
            try {
              applet = await toPromise(this._groupStore.applets.get(appletHash)!);
            } catch (e) {
              console.warn('@group-area-sidebar: failed to load applet entry: ', e);
            }
            if (applet) {
              try {
                const distributionInfo: DistributionInfo = JSON.parse(applet.distribution_info);
                if (distributionInfo.type === 'web2-tool-list') {
                  const toolInfo = await this._mossStore.toolInfoFromRemote(
                    distributionInfo.info.toolListUrl,
                    distributionInfo.info.toolId,
                    distributionInfo.info.versionBranch,
                  );
                  iconSrc = toolInfo?.icon;
                }
              } catch (e) {
                console.warn('@group-area-sidebar: failed to resolve tool icon: ', e);
              }
            }
            return [appletHash, applet, iconSrc] as [
              AppletHash,
              Applet | undefined,
              string | undefined,
            ];
          }),
        ),
      ),
    () => [this._groupStore, this._mossStore],
  );

  private _collapsed = new StoreSubscriber(
    this,
    () => this._mossStore.appletSidebarCollapsed,
    () => [this._mossStore],
  );

  @state()
  get collapsed(): boolean | null {
    return this._collapsed.value;
  }

  updated() {
    this.toggleAttribute('collapsed', !!this.collapsed);
  }

  amIPrivileged(): boolean {
    return (
      this.myAccountabilities.value.status === 'complete' &&
      amIPrivileged(this.myAccountabilities.value.value)
    );
  }

  renderAppletButtons(applets: ReadonlyMap<EntryHash, AppletStore>) {
    const groupId = encodeHashToBase64(this._groupStore!.groupDnaHash);

    let customAppletOrder = this._mossStore.persistedStore.groupAppletOrder.value(groupId);
    if (!customAppletOrder) {
      customAppletOrder = Array.from(applets.entries())
        .sort(([aHash, a], [bHash, b]) =>
          this.toolName(aHash, a.applet).localeCompare(this.toolName(bHash, b.applet)),
        )
        .map(([hash, _profile]) => encodeHashToBase64(hash));
      this._mossStore.persistedStore.groupAppletOrder.set(customAppletOrder, groupId);
    }
    Array.from(applets.entries()).forEach(([hash, _]) => {
      if (!customAppletOrder!.includes(encodeHashToBase64(hash))) {
        customAppletOrder!.splice(0, 0, encodeHashToBase64(hash));
      }
      this._mossStore.persistedStore.groupAppletOrder.set(customAppletOrder!, groupId);
      this.requestUpdate();
    });

    return html`
      <div class="column;" style="position: relative;">
        <div
          class="row center-content dropzone dropzone-top ${this.collapsed ? '' : 'dropzone-wide'}"
          style="position: absolute;"
          @dragenter=${(e: DragEvent) => {
            (e.target as HTMLElement).classList.add('active');
          }}
          @dragleave=${(e: DragEvent) => {
            (e.target as HTMLElement).classList.remove('active');
          }}
          @dragover=${(e: DragEvent) => {
            e.preventDefault();
          }}
          @drop=${(e: DragEvent) => {
            e.preventDefault();
            const dropAppletId = undefined;
            storeNewAppletOrder(this.dragged!, dropAppletId, groupId);
            this.requestUpdate();
          }}
        >
          <div class="dropzone-indicator ${this.collapsed ? '' : 'dropzone-indicator-wide'}"></div>
        </div>
        ${repeat(
          Array.from(applets.entries()).sort(
            ([a_hash, _a], [b_hash, _b]) =>
              customAppletOrder!.indexOf(encodeHashToBase64(a_hash)) -
              customAppletOrder!.indexOf(encodeHashToBase64(b_hash)),
          ),
          ([appletHash, _appletStore]) => encodeHashToBase64(appletHash),
          ([appletHash, appletStore]) => html`
            <div style="position: relative;">
              <sl-tooltip
                content="${this.toolName(appletHash, appletStore.applet)}"
                placement="right"
                hoist
                id="${`groupAppletIcon#${encodeHashToBase64(appletHash)}`}"
              >
                <applet-sidebar-button
                  .appletStore=${appletStore}
                  .selected=${this.selectedAppletHash &&
                  this.selectedAppletHash.toString() === appletStore.appletHash.toString()}
                  ?collapsed=${this.collapsed}
                  .indicated=${this.indicatedAppletHashes.includes(
                    encodeHashToBase64(appletStore.appletHash),
                  )}
                  placement="bottom"
                  @contextmenu=${(e: MouseEvent) => {
                    e.preventDefault();
                    this.dispatchEvent(
                      new CustomEvent('open-tool-info', {
                        detail: {
                          kind: 'activated-applet',
                          appletHash: appletStore.appletHash,
                          applet: appletStore.applet,
                          toolName: this.toolName(appletStore.appletHash, appletStore.applet),
                        },
                        bubbles: true,
                        composed: true,
                      }),
                    );
                  }}
                  @click=${() => {
                    this.dispatchEvent(
                      new CustomEvent('applet-selected', {
                        detail: {
                          groupDnaHash: this._groupStore!.groupDnaHash,
                          appletHash: appletStore.appletHash,
                        },
                        bubbles: true,
                        composed: true,
                      }),
                    );
                    appletStore.clearNotificationStatus();
                  }}
                  draggable="true"
                  @dragstart=${(e: DragEvent) => {
                    (e.target as HTMLElement).classList.add('dragging');
                    this.dragged = encodeHashToBase64(appletHash);
                  }}
                  @dragend=${(e: DragEvent) => {
                    (e.target as HTMLElement).classList.remove('dragging');
                    Array.from(
                      (
                        e.target as HTMLElement
                      ).parentElement!.parentElement!.parentElement!.getElementsByClassName(
                        'dropzone',
                      ),
                    ).forEach((el) => {
                      el.classList.remove('active');
                    });
                    this.dragged = null;
                  }}
                >
                </applet-sidebar-button>
              </sl-tooltip>
              <div
                class="row center-content dropzone ${this.collapsed ? '' : 'dropzone-wide'}"
                style="position: absolute;"
                @dragenter=${(e: DragEvent) => {
                  (e.target as HTMLElement).classList.add('active');
                }}
                @dragleave=${(e: DragEvent) => {
                  (e.target as HTMLElement).classList.remove('active');
                }}
                @dragover=${(e: DragEvent) => {
                  e.preventDefault();
                }}
                @drop=${(e: DragEvent) => {
                  e.preventDefault();
                  const dropAppletId = (e.target as HTMLElement).previousElementSibling!.id.slice(
                    16,
                  );
                  storeNewAppletOrder(this.dragged!, dropAppletId, groupId);
                  this.requestUpdate();
                }}
              >
                <div
                  class="dropzone-indicator ${this.collapsed ? '' : 'dropzone-indicator-wide'}"
                ></div>
              </div>
            </div>
          `,
        )}
      </div>
    `;
  }

  renderAppletButtonsLoading() {
    if (!this._groupStore) return html`group hash undefined.`;
    switch (this._groupApplets.value.status) {
      case 'pending':
        return html`<sl-skeleton
            style="--color: var(--moss-color-accent); height: ${this.collapsed
              ? '35px'
              : '32px'}; width: ${this.collapsed
              ? '35px'
              : '100%'}; margin: 3px 0; --border-radius: 12px;"
            effect="pulse"
          ></sl-skeleton>
          <sl-skeleton
            style="--color: var(--moss-color-accent); height: ${this.collapsed
              ? '35px'
              : '32px'}; width: ${this.collapsed
              ? '35px'
              : '100%'}; margin: 3px 0; --border-radius: 12px;"
            effect="pulse"
          ></sl-skeleton>
          <sl-skeleton
            style="--color: var(--moss-color-accent); height: ${this.collapsed
              ? '35px'
              : '32px'}; width: ${this.collapsed
              ? '35px'
              : '100%'}; margin: 3px 0; --border-radius: 12px;"
            effect="pulse"
          ></sl-skeleton> `;
      case 'error':
        console.error('ERROR: ', this._groupApplets.value.error);
        return html`<display-error
          .headline=${msg('Error displaying the Tools')}
          tooltip
          .error=${this._groupApplets.value.error}
        ></display-error>`;
      case 'complete': {
        const noRunning = this._groupApplets.value.value.size === 0;
        if (noRunning) return html``;
        return this.renderAppletButtons(this._groupApplets.value.value);
      }
    }
  }

  renderHomeNotificationBadge() {
    const counts = this._groupNotifications.value;
    if (!counts) return html``;

    let urgency: string | undefined;
    let count: number | undefined;
    if (counts.high > 0) {
      urgency = 'high';
      count = counts.high;
    } else if (counts.medium > 0) {
      urgency = 'medium';
      count = counts.medium;
    } else if (counts.low > 0) {
      urgency = 'low';
      count = counts.low;
    }

    if (!urgency || urgency === 'low' || !count) return html``;

    return html`
      <div
        class="row center-content home-notification-dot ${this.collapsed
          ? 'home-notification-dot-collapsed'
          : ''}"
      >
        ${count}
      </div>
    `;
  }

  groupName() {
    switch (this._groupProfile.value.status) {
      case 'pending':
        return msg('Loading...');
      case 'complete':
        return this._groupProfile.value.value[0]?.name
          ? this._groupProfile.value.value[0]?.name
          : 'unknown';
      case 'error':
        return 'ERROR';
    }
  }

  renderMyProfileAvatar() {
    switch (this._myProfile.value.status) {
      case 'pending':
        return html`<sl-skeleton
          style="height: var(--size, ${this.collapsed ? '35px' : '32px'}); width: var(--size, ${this
            .collapsed
            ? '35px'
            : '32px'}); --border-radius: 50%"
          effect="pulse"
        ></sl-skeleton> `;
      case 'complete':
        return html`
          ${this._myProfile.value.value?.entry?.fields.avatar
            ? html`<img
                class="icon ${this.collapsed ? 'icon-large' : ''}"
                .src=${this._myProfile.value.value.entry.fields.avatar}
                alt=${msg('my profile image')}
              />`
            : html` <holo-identicon
                .disableCopy=${true}
                .disableTooltip=${true}
                .hash=${this._groupStore.groupClient.myPubKey}
                .size=${32}
              >
              </holo-identicon>`}
        `;
      case 'error':
        // console.error('Failed to fetch group profile: ', this._myProfile.value.error);
        return html`<display-error
          tooltip
          .headline=${msg('Failed to read your profile')}
          .error=${conductorErrorMessage(this._myProfile.value.error)}
        ></display-error>`;
    }
  }

  myProfileNickName() {
    switch (this._myProfile.value.status) {
      case 'pending':
        return msg('Loading...');
      case 'complete':
        return this._myProfile.value.value?.entry.nickname
          ? this._myProfile.value.value?.entry.nickname
          : 'unknown';
      case 'error':
        return 'ERROR';
    }
  }

  numPeersOnline(): number | undefined {
    return this._onlinePeersCount.value;
  }

  renderPeersOnline() {
    const count = this.numPeersOnline();
    if (count === undefined) return html`??<span style="opacity: 0.3;">/??</span>`;
    const totalPeers = this.totalMembers() - 1;
    return html`${count}<span style="opacity: 0.3;">/${totalPeers}</span>`;
  }

  numUnjoinedTools(): number | undefined {
    if (this._unjoinedApplets.value.status !== 'complete') return undefined;
    const unjoinedAppletHashesB64 = Array.from(this._unjoinedApplets.value.value.keys()).map((h) =>
      encodeHashToBase64(h),
    );

    return unjoinedAppletHashesB64.filter((hB64) => !this._ignoredApplets.value.includes(hB64))
      .length;
  }

  hasInactiveTools(): boolean {
    return this.inactiveToolsDialog?.hasInactiveTools() ?? false;
  }

  private showMember(member: AgentAndTzOffset) {
    const me = encodeHashToBase64(this._groupStore.groupClient.myPubKey);
    if (me === encodeHashToBase64(member.agent)) {
      this.dispatchEvent(new CustomEvent('my-profile-clicked', { composed: true }));
      return;
    }
    this._selectedAgent = member;
    this._memberProfileDialog.show();
  }

  /**
   * A dimmed sidebar entry for a tool that is present in the group but not
   * currently running for me — either activatable (a peer added it, I haven't
   * joined) or disabled (installed locally but turned off). The badge icon and
   * action distinguish the two states. Left-click and right-click both run the
   * same action (open the activate / re-enable affordance).
   */
  private renderDimmedTool(opts: {
    logo: unknown;
    name: string;
    badge: unknown;
    tooltip: string;
    onClick: () => void;
  }) {
    return html`
      <sl-tooltip content="${opts.tooltip}" placement="right" hoist>
        <button
          class="btn dimmed-tool"
          style="${this.collapsed ? '' : 'width: 100%; box-sizing: border-box;'}"
          @click=${opts.onClick}
          @contextmenu=${(e: MouseEvent) => {
            e.preventDefault();
            opts.onClick();
          }}
        >
          ${this.collapsed
            ? html`<div class="row items-center" style="position: relative;">
                ${opts.logo}
                <div class="dimmed-badge dimmed-badge-collapsed row center-content">
                  ${opts.badge}
                </div>
              </div>`
            : html`<div class="row items-center" style="width: 100%;">
                ${opts.logo}
                <div class="name" style="margin-left: 4px; flex: 1;">${opts.name}</div>
                <div class="dimmed-badge dimmed-badge-inline row center-content">${opts.badge}</div>
              </div>`}
        </button>
      </sl-tooltip>
    `;
  }

  private renderDimmedLogo(iconSrc: string | undefined, alt: string) {
    const size = this.collapsed ? '35px' : '28px';
    if (iconSrc) {
      return html`<img
        src=${iconSrc}
        alt=${alt}
        style="height: ${size}; width: ${size}; border-radius: 8px;"
      />`;
    }
    return html`<div
      class="column center-content fallback-logo"
      style="height: ${size}; width: ${size};"
    >
      ?
    </div>`;
  }

  renderActivatableTools() {
    if (this._activatableTools.value.status !== 'complete') return html``;
    const ignored = this._ignoredApplets.value || [];
    const entries = this._activatableTools.value.value.filter(
      ([appletHash, applet]) => !!applet && !ignored.includes(encodeHashToBase64(appletHash)),
    );
    if (entries.length === 0) return html``;
    return html`${entries.map(([appletHash, applet, iconSrc]) =>
      this.renderDimmedTool({
        logo: this.renderDimmedLogo(iconSrc, this.toolName(appletHash, applet!)),
        name: this.toolName(appletHash, applet!),
        badge: activateToolIcon(13),
        tooltip: msg('Not joined yet. Click to join.'),
        onClick: () => {
          this.dispatchEvent(
            new CustomEvent('open-tool-info', {
              detail: {
                kind: 'activate-applet',
                groupDnaHash: this._groupStore.groupDnaHash,
                appletHash,
                applet: applet!,
                toolName: this.toolName(appletHash, applet!),
              },
              bubbles: true,
              composed: true,
            }),
          );
        },
      }),
    )}`;
  }

  renderDisabledTools() {
    if (this._disabledApplets.value.status !== 'complete') return html``;
    const entries = Array.from(this._disabledApplets.value.value.entries());
    if (entries.length === 0) return html``;
    return html`${entries.map(([appletHash, appletStore]) =>
      this.renderDimmedTool({
        logo: html`<applet-logo-raw
          .toolIdentifier=${{ type: 'instance', appletHash }}
          style="--size: ${this.collapsed ? '35px' : '28px'}; --border-radius: 8px;"
        ></applet-logo-raw>`,
        name: this.toolName(appletHash, appletStore.applet),
        badge: rebootIcon(12),
        tooltip: msg('Paused. Click to resume.'),
        onClick: () => {
          this.dispatchEvent(
            new CustomEvent('open-reenable-tool', {
              detail: {
                groupDnaHash: this._groupStore.groupDnaHash,
                appletHash,
                applet: appletStore.applet,
                toolName: this.toolName(appletHash, appletStore.applet),
              },
              bubbles: true,
              composed: true,
            }),
          );
        },
      }),
    )}`;
  }

  /** Not on my own profile. */
  private renderSafetyButton(agent: AgentPubKey) {
    const key = encodeHashToBase64(agent);
    if (key === encodeHashToBase64(this._groupStore.groupClient.myPubKey)) return html``;
    const hidden = this._groupStore.isAgentHidden(key);
    return html`<button
      class="moss-button-secondary"
      style="padding: 4px 10px; font-size: 12px; border-radius: 8px;"
      @click=${() => {
        if (hidden) this._groupStore.unhideAgent(agent);
        else void openMemberSafetyDialog(this._groupStore, agent);
        this._memberProfileDialog.hide();
      }}
    >
      ${hidden ? msg('Unblock') : msg('Block or report')}
    </button>`;
  }

  renderMemberProfile() {
    return html`
      <div class="column" style="margin-bottom: 40px; position: relative;">
        <div style="position: absolute; top: 10px; right: 10px;">
          ${this.renderSafetyButton(this._selectedAgent!.agent)}
        </div>
        <moss-profile-detail
          no-additional-fields
          .agentPubKey=${this._selectedAgent?.agent}
          style="margin-top: 40px;"
        ></moss-profile-detail>
        <party-friend-button
          .agent=${this._selectedAgent!.agent}
          style="margin-top: 16px;"
        ></party-friend-button>
        <div class="row items-center justify-center" style="margin-top: 9px;">
          <copy-hash
            .hash=${encodeHashToBase64(this._selectedAgent!.agent)}
            .tooltipText=${msg('click to copy public key')}
            shortened
          ></copy-hash>
          <sl-tooltip
            .content=${msg(
              "This is peer's public key. Use it to confirm the identity of the profile.",
            )}
          >
            <span style="margin-left:5px; opacity: 0.5;"
              >${questionMarkInfoIcon(20)}</span
            ></sl-tooltip
          >
        </div>
        <div class="row" style="align-items: center; margin-top: 20px;">
          <span style="font-weight: bold; margin-right: 10px;">${msg('Role:')}</span>
          <agent-permission .agent=${this._selectedAgent?.agent}></agent-permission>
        </div>
        <div class="row" style="align-items: center; margin-top: 15px;">
          <span style="font-weight: bold; margin-right: 10px;">${msg('Local Time:')}</span>
          ${this._selectedAgent?.tzUtcOffset
            ? html`<span
                >${localTimeFromUtcOffset(this._selectedAgent.tzUtcOffset)}
                (${relativeTzOffsetString(
                  this._mossStore.tzUtcOffset(),
                  this._selectedAgent.tzUtcOffset,
                )},
                ${UTCOffsetStringFromOffsetMinutes(this._selectedAgent.tzUtcOffset)})</span
              >`
            : html`<span>${msg('unknown')}</span>`}
        </div>
      </div>
    `;
  }

  render() {
    return html`
      <inactive-tools-dialog
        @open-library-requested=${(e: CustomEvent) => {
          this.dispatchEvent(
            new CustomEvent('add-tool-requested', {
              detail: e.detail,
              bubbles: false,
              composed: true,
            }),
          );
        }}
      ></inactive-tools-dialog>
      <moss-dialog
        width="670px"
        class="gradient"
        headerAlign="center"
        id="member-profile"
        noHeader="true"
        style="position: relative;"
      >
        <div slot="content">${this._selectedAgent ? this.renderMemberProfile() : ``}</div>
      </moss-dialog>
      ${this.collapsed
        ? ''
        : html`
            <div class="hub-bar">
              <span class="hub-bar-title">${this.groupName()}</span>
              <span class="hub-bar-note" style="margin-left: auto;"
                >${this.renderPeersOnline()}</span
              >
            </div>
          `}
      <div class="column flex-1 container ${this.collapsed ? 'items-center' : ''}">
        <!-- group home button -->
        <sl-tooltip
          content="${this.groupName()}"
          placement="right"
          hoist
          ?disabled=${!this.collapsed}
        >
          <button
            class="hub-nav-item home ${!this.selectedAppletHash ? 'selected' : ''}"
            aria-label=${msg('Party overview')}
            @click=${() => {
              this._groupStore.clearGroupNotificationStatus();
              this.dispatchEvent(
                new CustomEvent('group-home-selected', {
                  bubbles: false,
                  composed: true,
                }),
              );
            }}
          >
            <sl-icon .src=${wrapPathInSvg(mdiViewGridOutline)}></sl-icon>
            ${this.collapsed ? '' : msg('Party overview')} ${this.renderHomeNotificationBadge()}
          </button>
        </sl-tooltip>

        <div>
          <voice-party ?collapsed=${this.collapsed}></voice-party>
        </div>

        <div>
          <live-party
            ?collapsed=${this.collapsed}
            .selectedAppletHash=${this.selectedAppletHash}
          ></live-party>
        </div>

        <!-- Tool Buttons -->
        ${this.collapsed
          ? html`<div class="ruler"></div>`
          : html`<div class="hub-section-title">${msg('Installed games')}</div>`}
        ${this.renderAppletButtonsLoading()}

        <!-- Disabled tools (installed locally but turned off) -->
        ${this.renderDisabledTools()}

        <!-- Activatable tools (peers use them, I haven't joined yet) -->
        ${this.renderActivatableTools()}

        <!-- Add game button, for those who can add one -->
        ${!this.amIPrivileged()
          ? html``
          : html`<sl-tooltip
              hoist
              content="${msg('Add a new tool for the group')}"
              placement="bottom"
            >
              <button
                class="hub-nav-item add-game"
                aria-label=${msg('Add a new tool for the group')}
                @click=${async () => {
                  // Check if there are inactive tools first
                  if (this.hasInactiveTools()) {
                    this.inactiveToolsDialog?.show();
                  } else {
                    // No inactive tools, proceed directly to library
                    this.dispatchEvent(
                      new CustomEvent('add-tool-requested', {
                        detail: { groupHash: this._groupStore.groupDnaHash },
                        bubbles: false,
                        composed: true,
                      }),
                    );
                  }
                }}
              >
                ${plusIcon()} ${this.collapsed ? '' : msg('Add game')}
              </button>
            </sl-tooltip>`}
        ${this.collapsed
          ? ''
          : html`
              <div class="hub-section-title">
                ${msg('Members')} <span>${this.totalMembers()}</span>
              </div>
              <group-peers-status
                @profile-selected=${(e: CustomEvent<AgentAndTzOffset>) => this.showMember(e.detail)}
              ></group-peers-status>
            `}
      </div>
      <!-- menu folding toggle -->
      <div class="footer">
        <sl-tooltip
          content="${this.collapsed ? msg('Expand sidebar') : msg('Fold sidebar')}"
          placement="right"
          hoist
        >
          <button
            class="menu-fold-toggle"
            aria-label=${this.collapsed ? msg('Expand sidebar') : msg('Fold sidebar')}
            @click=${() => {
              this._mossStore.setAppletSidebarCollapsed(!this.collapsed);
            }}
          >
            ${this.collapsed ? chevronDoubleRightIcon(18) : chevronDoubleLeftIcon(18)}
          </button>
        </sl-tooltip>
      </div>
    `;
  }

  static styles = [
    mossStyles,
    hubStyles,
    css`
      :host {
        display: flex;
        flex-direction: column;
        flex: 0 0 auto;
        box-sizing: border-box;
        width: 264px;
        min-height: 0;
        position: relative;
        background: var(--moss-color-surface);
        color: var(--moss-color-text);
        border-right: 1px solid var(--moss-color-border);
      }
      :host([collapsed]) {
        width: 64px;
      }

      .container {
        box-sizing: border-box;
        position: relative;
        padding: 12px;
        min-height: 0;
        overflow-y: auto;
        overflow-x: hidden;
        scrollbar-width: thin;
      }

      .home {
        position: relative;
      }

      .add-game {
        color: var(--moss-color-text-muted);
      }

      .footer {
        display: flex;
        padding: 10px 20px;
        border-top: 1px solid var(--moss-color-border);
      }

      .ruler {
        height: 1px;
        width: 32px;
        margin: 12px 0;
        background: var(--moss-color-border);
      }

      .btn {
        all: unset;
        padding: 4px;
        border-radius: 12px;
        margin: 2px 0;
        font-size: 16px;
        cursor: pointer;
      }

      .btn:hover:not(.selected) {
        background: color-mix(in srgb, var(--moss-color-nav-selected) 52%, transparent);
      }

      .btn:focus-visible {
        border: 2px solid var(--moss-color-accent);
        padding: 2px;
      }

      .dimmed-tool {
        opacity: 0.55;
        border-left: 2px dashed var(--moss-color-text);
        border-radius: 0 12px 12px 0;
        transition: opacity 0.15s ease;
      }
      .dimmed-tool:hover {
        opacity: 1;
      }
      .dimmed-tool .name {
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        min-width: 0;
      }
      .dimmed-badge {
        height: 16px;
        width: 16px;
        border-radius: 50%;
        background: var(--moss-color-accent);
        color: var(--moss-color-text-on-accent);
        flex: 0 0 auto;
      }
      .dimmed-badge-collapsed {
        position: absolute;
        bottom: -3px;
        left: 22px;
      }
      .dimmed-badge-inline {
        margin-left: auto;
        margin-right: 4px;
      }
      .fallback-logo {
        background: var(--moss-color-accent);
        border-radius: 8px;
        color: var(--moss-color-text-on-accent);
      }

      .icon {
        height: 32px;
        width: 32px;
        border-radius: var(--border-radius, 50%);
      }

      .icon-large {
        height: 35px;
        width: 35px;
      }

      .selected {
        background: var(--moss-color-nav-selected);
        color: var(--moss-color-text);
      }

      .menu-fold-toggle {
        all: unset;
        cursor: pointer;
        color: var(--moss-color-text-muted);
      }

      .menu-fold-toggle:focus-visible {
        outline: 2px solid var(--moss-color-accent);
        border-radius: 4px;
      }

      .home-notification-dot {
        position: absolute;
        top: 0px;
        right: 0px;
        font-weight: bold;
        background: var(--moss-color-accent);
        border-radius: 4px;
        height: 16px;
        min-width: 10px;
        color: var(--moss-color-text-on-accent);
        font-size: 12px;
        padding: 0 3px;
        z-index: 1;
      }

      .home-notification-dot-collapsed {
        top: -3px;
        right: -4px;
      }

      .dropzone {
        position: absolute;
        bottom: -10px;
        height: 20px;
        width: 42px;
        z-index: 1;
      }

      .dropzone-top {
        top: -8px;
        bottom: unset;
      }

      .dropzone-wide {
        width: 100%;
      }

      .dropzone-indicator {
        position: absolute;
        width: 42px;
        background: var(--moss-color-accent);
        height: 4px;
        border-radius: 2px;
        display: none;
      }

      .active .dropzone-indicator {
        display: block;
      }

      .dropzone-indicator-wide {
        width: 100%;
      }
    `,
  ];
}

function storeNewAppletOrder(
  draggedHash: AppletId,
  droppedHash: AppletId | undefined,
  groupId: DnaHashB64,
) {
  if (draggedHash === droppedHash) return;
  // TODO potentially make this more resilient and remove elements of deleted groups
  const persistedStore = new PersistedStore();
  const groupAppletOrder = persistedStore.groupAppletOrder.value(groupId);
  const currentIdx = groupAppletOrder.indexOf(draggedHash);
  groupAppletOrder.splice(currentIdx, 1);
  const newIdx = droppedHash ? groupAppletOrder.indexOf(droppedHash) + 1 : 0;
  groupAppletOrder.splice(newIdx, 0, draggedHash);
  persistedStore.groupAppletOrder.set(groupAppletOrder, groupId);
}
