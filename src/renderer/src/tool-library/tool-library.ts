import { css, html, LitElement, nothing } from 'lit';
import { customElement, query, state } from 'lit/decorators.js';
import { localized, msg, str } from '@lit/localize';
import { StoreSubscriber } from '@holochain-open-dev/stores';
import { getPrimaryVersionBranch } from '../utils.js';
import {
  DeveloperCollective,
  ToolCompatibilityId,
  ToolCurationConfig,
  ToolCurationList,
  ToolCurator,
} from '@theweave/moss-types';
import { UnifiedToolEntry } from '../types.js';
import { fetchUnifiedTools } from './fetch-unified-tools.js';
import { DEFAULT_PRODUCTION_TOOL_CURATION_CONFIGS } from './curation-configs.js';

import '@shoelace-style/shoelace/dist/components/card/card.js';
import '@shoelace-style/shoelace/dist/components/icon/icon.js';
import '@shoelace-style/shoelace/dist/components/button/button.js';
import '@shoelace-style/shoelace/dist/components/switch/switch.js';

import { hubStyles, mossStyles } from '../shared-styles.js';
import { filterGames, gameTags, partiesWithGame } from '../hub/game-filter.js';
import { runningGameOfParty } from '../hub/launch-game.js';
import '../hub/quick-jump.js';
import { sortFriends } from '../lobby/lobby-view.js';
import '../career/elements/career-page.js';
import '../clans/elements/clan-page.js';
import '../lobby/elements/find-players.js';
import '../lobby/elements/friends-list.js';
import '../matches/elements/match-history.js';
import '../open-matches/elements/open-matches-page.js';
import { OPEN_MATCHES_PAGE_EVENT } from '../open-matches/open-matches-event.js';
import '../quick-match/elements/play-now-card.js';
import '../quick-match/elements/play-now-waiting.js';
import {
  mdiAccountHeartOutline,
  mdiAccountSearchOutline,
  mdiBookshelf,
  mdiChartBar,
  mdiCompassOutline,
  mdiFormatListBulleted,
  mdiShieldAccountOutline,
  mdiSwordCross,
  mdiPaletteOutline,
  mdiTrophyOutline,
} from '@mdi/js';
import { notifyError, wrapPathInSvg } from '@holochain-open-dev/elements';
import './elements/curation-list-manager.js';
import './elements/installable-tools.js';
import { mossStoreContext } from '../context.js';
import { consume } from '@lit/context';
import { MossStore } from '../moss-store.js';
import { groupStoreContext } from '../groups/context.js';
import { GroupStore } from '../groups/group-store.js';
import { DnaHashB64, decodeHashFromBase64 } from '@holochain/client';
import { InstallToolDialog } from './elements/install-tool-dialog.js';
import './elements/install-tool-dialog.js';
import { ToolAndCurationInfo, ToolListUrl } from '../types';
import '../ui/moss-dialog.js';
import '../theme/elements/library-themes.js';
import { MossDialog } from '../ui/moss-dialog';
import { NamedUrl, UrlListManager } from './elements/curation-list-manager';

enum ToolLibraryView {
  Main,
  OpenMatches,
  Players,
  Friends,
  Clan,
  Career,
  Matches,
  Installed,
  Themes,
}

@localized()
@customElement('tool-library')
export class ToolLibrary extends LitElement {
  @consume({ context: mossStoreContext, subscribe: true })
  mossStore!: MossStore;

  @consume({ context: groupStoreContext, subscribe: true })
  groupStore: GroupStore | undefined; // will only be defined if the Tools library is being accessed from within a group

  private _installedToolGroups = new StoreSubscriber(
    this,
    () => this.mossStore.installedToolGroups,
    () => [this.mossStore],
  );

  @state()
  view: ToolLibraryView = ToolLibraryView.Main;

  @query('#install-tool-dialog')
  _installToolDialog!: InstallToolDialog;

  @query('#curation-dialog')
  _curationListDialog!: MossDialog;

  @query('#curation-manager')
  _curationManagerDialog!: UrlListManager;

  @state()
  _selectedTool: ToolAndCurationInfo | undefined;

  @state()
  _selectedGroupDnaHash: DnaHashB64 | undefined;

  @state()
  allDeveloperCollectives: Record<ToolListUrl, DeveloperCollective> = {};

  @state()
  availableTools: Record<ToolCompatibilityId, ToolAndCurationInfo> = {};

  private _lobby = new StoreSubscriber(
    this,
    () => this.mossStore.lobby.state,
    () => [this.mossStore],
  );

  private _quickMatch = new StoreSubscriber(
    this,
    () => this.mossStore.quickMatch.state,
    () => [this.mossStore],
  );

  private _clanChat = new StoreSubscriber(
    this,
    () => this.mossStore.clans.chat.state,
    () => [this.mossStore],
  );

  private _clans = new StoreSubscriber(
    this,
    () => this.mossStore.clans.state,
    () => [this.mossStore],
  );

  private _openMatches = new StoreSubscriber(
    this,
    () => this.mossStore.openMatches.state,
    () => [this.mossStore],
  );

  @state()
  curationLists: { curator: ToolCurator; list: ToolCurationList }[] = [];

  @state()
  _toolCurationConfigs: ToolCurationConfig[] = [];

  @state()
  unifiedTools: Map<string, UnifiedToolEntry> = new Map();

  @state()
  searchText = '';

  @state()
  libraryReachable = true;

  @state()
  sortMode: 'releaseDesc' | 'releaseAsc' | 'alphaAsc' | 'alphaDesc' = 'releaseDesc';

  // Empty string means "all tags" (no tag filtering).
  @state()
  selectedTag = '';

  /** */
  private _showOpenMatches = () => (this.view = ToolLibraryView.OpenMatches);

  connectedCallback() {
    super.connectedCallback();
    window.addEventListener(OPEN_MATCHES_PAGE_EVENT, this._showOpenMatches);
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    window.removeEventListener(OPEN_MATCHES_PAGE_EVENT, this._showOpenMatches);
  }

  async firstUpdated() {
    /** Set initial config */
    // why: an explicit --tool-curation-url CLI override (used by the E2E test
    // harness) takes precedence over both dev config and persisted user config,
    // so a test can deterministically point at a local fixture.
    const cliOverride = await window.electronAPI.getToolCurationOverride();
    // In applet dev mode, we use a fake list generated from the weave.dev.config
    if (cliOverride) {
      this._toolCurationConfigs = [{ url: cliOverride, useLists: ['default'] }];
    } else if (!!this.mossStore.appletDevConfig) {
      this._toolCurationConfigs = this.mossStore.appletDevConfig.toolCurations;
    } else {
      // Get list of lists from localStorage
      const json: string | null = window.localStorage.getItem('mossCurationConfig');
      if (json) {
        try {
          const urls = JSON.parse(json) as string[];
          this._toolCurationConfigs = urls.map((url) => ({ url, useLists: ['default'] })); // TODO: handle multiple useLists
        } catch {
          this._toolCurationConfigs = DEFAULT_PRODUCTION_TOOL_CURATION_CONFIGS;
        }
      } else {
        // If none, use default
        this._toolCurationConfigs = DEFAULT_PRODUCTION_TOOL_CURATION_CONFIGS;
      }
    }
    /** Initialize curation list manager */
    await this._curationManagerDialog.initializeList(this._toolCurationConfigs.map((i) => i.url));
    /** Load tools from config */
    await this.fetchToolLists();
  }

  /** */
  async fetchToolLists() {
    const result = await fetchUnifiedTools(
      this._toolCurationConfigs,
      this.mossStore.devModeToolLibrary,
    );
    this.unifiedTools = result.unifiedTools;
    this.libraryReachable = result.libraryReachable;
    this.allDeveloperCollectives = result.developerCollectives;
    this.availableTools = result.availableTools;
    this.mossStore.storeGames.set(result.availableTools);
    this.curationLists = result.curationLists;
  }

  resetView() {
    this.view = ToolLibraryView.Main;
  }

  /** The games of the page: all of them, or those that a party of mine has. */
  private gamesOfPage(page: ToolLibraryView): UnifiedToolEntry[] {
    const games = Array.from(this.unifiedTools.values()).filter((game) => {
      const primary = getPrimaryVersionBranch(game);
      return primary && !primary.toolInfoAndVersions.deprecation;
    });
    if (page !== ToolLibraryView.Installed) return games;
    const installed = this._installedToolGroups.value;
    if (installed.status !== 'complete') return [];
    return games.filter((game) => partiesWithGame(game, installed.value).length > 0);
  }

  private renderFilters(tags: string[], activeTag: string, shown: number, total: number) {
    return html`
      <div slot="filters" class="row items-center filters">
        ${['', ...tags].map(
          (tag) => html`
            <button
              class="hub-pill ${tag === activeTag ? 'selected' : ''}"
              aria-pressed=${tag === activeTag ? 'true' : 'false'}
              @click=${() => (this.selectedTag = tag)}
            >
              ${tag || msg('All')}
            </button>
          `,
        )}
        <span class="hub-bar-note" style="margin-left: auto;"
          >${msg(str`Showing ${shown} of ${total}`)}</span
        >
        <select
          class="sort-select"
          aria-label=${msg('Sort by')}
          @change=${(e: Event) => {
            this.sortMode = (e.target as HTMLSelectElement).value as typeof this.sortMode;
          }}
        >
          <option value="releaseDesc" ?selected=${this.sortMode === 'releaseDesc'}>
            ${msg('Newest first')}
          </option>
          <option value="releaseAsc" ?selected=${this.sortMode === 'releaseAsc'}>
            ${msg('Oldest first')}
          </option>
          <option value="alphaAsc" ?selected=${this.sortMode === 'alphaAsc'}>
            ${msg('Name (A–Z)')}
          </option>
          <option value="alphaDesc" ?selected=${this.sortMode === 'alphaDesc'}>
            ${msg('Name (Z–A)')}
          </option>
        </select>
      </div>
    `;
  }

  private async launchGame(e: CustomEvent<{ tool: UnifiedToolEntry; groupDnaHash: DnaHashB64 }>) {
    const { tool, groupDnaHash } = e.detail;
    const appletHash = await runningGameOfParty(this.mossStore, tool, groupDnaHash);
    if (!appletHash) {
      notifyError(msg('This game is not running in the party. Open the party to start it.'));
      return;
    }
    this.dispatchEvent(
      new CustomEvent('applet-selected', {
        detail: { groupDnaHash: decodeHashFromBase64(groupDnaHash), appletHash },
        bubbles: true,
        composed: true,
      }),
    );
  }

  renderMainView() {
    const games = this.gamesOfPage(this.view);
    const tags = gameTags(games);
    // A tag that the current page does not have must not leave it empty.
    const activeTag = tags.includes(this.selectedTag) ? this.selectedTag : '';
    const shown = filterGames(games, { tag: activeTag, text: this.searchText });
    const isStore = this.view === ToolLibraryView.Main;
    return html`
      <div class="page">
        ${isStore && !activeTag && !this.searchText.trim()
          ? html`<play-now-card></play-now-card>`
          : ''}
        <installable-tools
          ?featured=${isStore && !activeTag && !this.searchText.trim()}
          .emptyText=${games.length > 0
            ? msg('No game matches the filter.')
            : isStore
              ? msg('No Tools available yet...')
              : msg('Your parties have no games yet. Install one from the store.')}
          .devCollectives=${this.allDeveloperCollectives}
          .unifiedTools=${shown}
          .libraryReachable=${this.libraryReachable}
          .sortMode=${this.sortMode}
          @launch-game=${this.launchGame}
          @install-tool-to-group=${(e) => {
            // Handle both old format (tool) and new format (unifiedTool + versionBranch)
            if (e.detail.unifiedTool) {
              const versionBranch = e.detail.versionBranch;
              const branchInfo = e.detail.unifiedTool.versionBranches.get(versionBranch);
              if (branchInfo) {
                // Convert to ToolAndCurationInfo for the install dialog (backward compatibility)
                const toolForDialog: ToolAndCurationInfo = {
                  toolCompatibilityId: branchInfo.toolCompatibilityId,
                  toolInfoAndVersions: branchInfo.toolInfoAndVersions,
                  latestVersion: branchInfo.latestVersion,
                  curationInfos: branchInfo.curationInfos,
                  toolListUrl: e.detail.unifiedTool.toolListUrl,
                  developerCollectiveId: e.detail.unifiedTool.developerCollectiveId,
                };
                this._selectedTool = toolForDialog;
                this._selectedGroupDnaHash = e.detail.groupDnaHash;
                setTimeout(async () => this._installToolDialog.open(this._selectedTool!), 50);
              }
            } else if (e.detail.tool) {
              // Old format for backward compatibility
              this._selectedTool = e.detail.tool;
              this._selectedGroupDnaHash = e.detail.groupDnaHash;
              setTimeout(async () => this._installToolDialog.open(this._selectedTool!), 50);
            }
          }}
          @applet-installed=${(_e) => {
            console.log('@group-home: GOT APPLET INSTALLED EVENT.');
            this.view = ToolLibraryView.Main;
            // re-dispatch event since for some reason it doesn't bubble further
            // this.dispatchEvent(
            //   new CustomEvent("applet-installed", {
            //     detail: e.detail,
            //     composed: true,
            //     bubbles: true,
            //   })
            // );
          }}
        >
          ${games.length > 0 ? this.renderFilters(tags, activeTag, shown.length, games.length) : ''}
        </installable-tools>
      </div>
    `;
  }

  /** */
  renderCurationLists() {
    return html`
      <moss-dialog id="curation-dialog" width="870px" headerAlign="center">
        <span slot="header">${msg('Tool Curation Lists')}</span>
        <div slot="content">
          <curation-list-manager
            id="curation-manager"
            @urls-changed=${async (e) => {
              const urls = e.detail.map((url: NamedUrl) => url.url);
              this._toolCurationConfigs = urls.map((url: string) => {
                return { url, useLists: ['default'] };
              });
              await this.fetchToolLists();
              window.localStorage.setItem('mossCurationConfig', JSON.stringify(urls));
            }}
          ></curation-list-manager>
        </div>
      </moss-dialog>
    `;
  }

  /** */
  renderContent() {
    switch (this.view) {
      case ToolLibraryView.Main:
        return this._quickMatch.value.searching
          ? html`<play-now-waiting></play-now-waiting>`
          : this.renderMainView();
      case ToolLibraryView.Installed:
        return this.renderMainView();
      case ToolLibraryView.OpenMatches:
        return html`<open-matches-page></open-matches-page>`;
      case ToolLibraryView.Players:
        return html`<find-players></find-players>`;
      case ToolLibraryView.Friends:
        return html`<friends-list></friends-list>`;
      case ToolLibraryView.Clan:
        return html`<clan-page></clan-page>`;
      case ToolLibraryView.Career:
        return html`<career-page></career-page>`;
      case ToolLibraryView.Matches:
        return html`<match-history></match-history>`;
      case ToolLibraryView.Themes:
        return html`<moss-library-themes></moss-library-themes>`;
    }
  }

  private pageTitle(): string {
    switch (this.view) {
      case ToolLibraryView.Main:
        return msg('Game Store');
      case ToolLibraryView.Installed:
        return msg('Installed Library');
      case ToolLibraryView.OpenMatches:
        return msg('Open matches');
      case ToolLibraryView.Players:
        return msg('Find players');
      case ToolLibraryView.Friends:
        return msg('Friends');
      case ToolLibraryView.Clan:
        return msg('Clan');
      case ToolLibraryView.Career:
        return msg('Career');
      case ToolLibraryView.Matches:
        return msg('Matches');
      case ToolLibraryView.Themes:
        return msg('Themes');
    }
  }

  /** Pages without games to filter. */
  private get withoutFilter(): boolean {
    return ![ToolLibraryView.Main, ToolLibraryView.Installed].includes(this.view);
  }

  private onlineFriends(): number | undefined {
    const { status, online, settings } = this._lobby.value;
    if (status !== 'on') return undefined;
    return sortFriends(settings.friends, online).filter(({ player }) => player).length;
  }

  private renderNavItem(
    view: ToolLibraryView,
    label: string,
    icon: string,
    count?: number,
    unread = false,
  ) {
    const selected = this.view === view;
    return html`
      <button
        class="hub-nav-item ${selected ? 'selected' : ''}"
        aria-current=${selected ? 'page' : 'false'}
        @click=${() => (this.view = view)}
      >
        <sl-icon .src=${wrapPathInSvg(icon)}></sl-icon>${label}
        ${count === undefined
          ? ''
          : html`<span
              class="count ${unread ? 'unread' : ''}"
              aria-label=${unread ? msg(str`${count} unread`) : nothing}
              >${count}</span
            >`}
      </button>
    `;
  }

  /** */
  render() {
    return html`
      ${this.renderCurationLists()}
      <group-context
        .groupDnaHash=${this._selectedGroupDnaHash
          ? decodeHashFromBase64(this._selectedGroupDnaHash)
          : undefined}
      >
        <install-tool-dialog
          id="install-tool-dialog"
          @install-tool-dialog-closed=${() => {
            this._selectedGroupDnaHash = undefined;
            this._selectedTool = undefined;
          }}
          @applet-installed=${() => {
            this._selectedGroupDnaHash = undefined;
            this._selectedTool = undefined;
            this.view = ToolLibraryView.Main;
          }}
        ></install-tool-dialog>
      </group-context>
      <aside class="hub-panel">
        <div class="hub-bar">
          <span class="hub-bar-title">${msg('Game Hub')}</span>
        </div>
        <nav class="panel-content">
          <div class="hub-section-title">${msg('Browse')}</div>
          ${this.renderNavItem(
            ToolLibraryView.Main,
            msg('Game Store'),
            mdiCompassOutline,
            this.gamesOfPage(ToolLibraryView.Main).length,
          )}
          ${this.renderNavItem(
            ToolLibraryView.Installed,
            msg('Installed Library'),
            mdiBookshelf,
            this.gamesOfPage(ToolLibraryView.Installed).length,
          )}
          ${this.renderNavItem(
            ToolLibraryView.OpenMatches,
            msg('Open matches'),
            mdiSwordCross,
            this._lobby.value.status === 'on' ? this._openMatches.value.matches.length : undefined,
          )}
          ${this.renderNavItem(
            ToolLibraryView.Players,
            msg('Find players'),
            mdiAccountSearchOutline,
            this._lobby.value.status === 'on' ? this._lobby.value.online.length : undefined,
          )}
          ${this.renderNavItem(
            ToolLibraryView.Friends,
            msg('Friends'),
            mdiAccountHeartOutline,
            this.onlineFriends(),
          )}
          ${this.renderNavItem(
            ToolLibraryView.Clan,
            msg('Clan'),
            mdiShieldAccountOutline,
            this._clanChat.value.unread || this._clans.value.clan?.members.length,
            this._clanChat.value.unread > 0,
          )}
          ${this.renderNavItem(ToolLibraryView.Career, msg('Career'), mdiChartBar)}
          ${this.renderNavItem(ToolLibraryView.Matches, msg('Matches'), mdiTrophyOutline)}
          <div class="hub-section-title">${msg('Manage')}</div>
          ${this.renderNavItem(ToolLibraryView.Themes, msg('Themes'), mdiPaletteOutline)}
          <button class="hub-nav-item" @click=${() => this._curationListDialog.show()}>
            <sl-icon .src=${wrapPathInSvg(mdiFormatListBulleted)}></sl-icon>${msg('Sources')}
          </button>
        </nav>
      </aside>
      <div class="column main">
        <div class="hub-bar">
          <span class="hub-bar-title">${this.pageTitle()}</span>
          <span class="hub-bar-note tagline">${msg('Peer-to-peer game catalogue')}</span>
          <quick-jump></quick-jump>
          ${this.withoutFilter
            ? ''
            : html`<input
                class="filter"
                type="search"
                placeholder=${msg('Filter titles...')}
                aria-label=${msg('Filter titles...')}
                .value=${this.searchText}
                @input=${(e: Event) => (this.searchText = (e.target as HTMLInputElement).value)}
              />`}
          <slot name="actions"></slot>
        </div>
        <div class="scroller">${this.renderContent()}</div>
      </div>
    `;
  }

  static styles = [
    mossStyles,
    hubStyles,
    css`
      :host {
        display: flex;
        flex: 1;
        min-width: 0;
        min-height: 0;
        color: var(--moss-color-text);
        background: var(--moss-color-app-bg);
      }
      .panel-content {
        flex: 1;
        overflow-y: auto;
        padding: 0 12px 12px;
      }
      .main {
        flex: 1;
        min-width: 0;
        min-height: 0;
      }
      .scroller {
        flex: 1;
        min-height: 0;
        overflow-y: auto;
        scrollbar-width: thin;
      }
      .page {
        padding: 24px;
      }
      .filters {
        gap: 8px;
        flex-wrap: wrap;
        margin: 0 0 20px;
      }
      .filter,
      .sort-select {
        box-sizing: border-box;
        height: 34px;
        padding: 0 12px;
        border: 1px solid var(--moss-color-border);
        border-radius: 8px;
        font: inherit;
        font-size: 12px;
        color: var(--moss-color-text);
        background: var(--moss-color-surface);
      }
      .filter {
        flex: 0 1 190px;
        min-width: 80px;
      }
      .filter::placeholder {
        color: var(--moss-color-text-subtle);
      }
      .filter:focus-visible,
      .sort-select:focus-visible {
        outline: 2px solid var(--moss-color-accent);
      }
      @media (max-width: 1300px) {
        .tagline {
          display: none;
        }
      }
      @media (max-width: 760px) {
        .hub-panel {
          display: none;
        }
      }
    `,
  ];
}
