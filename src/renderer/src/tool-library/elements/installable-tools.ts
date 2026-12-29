import { html, LitElement, css } from 'lit';
import { consume } from '@lit/context';
import { customElement, property, query, state } from 'lit/decorators.js';
import { localized, msg, str } from '@lit/localize';
import { DnaHashB64, decodeHashFromBase64 } from '@holochain/client';

import '@holochain-open-dev/elements/dist/elements/display-error.js';
import '@shoelace-style/shoelace/dist/components/card/card.js';
import '@shoelace-style/shoelace/dist/components/icon/icon.js';
import '@shoelace-style/shoelace/dist/components/spinner/spinner.js';
import '@shoelace-style/shoelace/dist/components/button/button.js';
import '../../groups/elements/invite/select-group.js';

import '../../groups/elements/group-context.js';

import { hubStyles, mossStyles } from '../../shared-styles.js';
import { partiesWithGame } from '../../hub/game-filter.js';
import '../../hub/game-art.js';
import { MossStore } from '../../moss-store.js';
import { mossStoreContext } from '../../context.js';
import { ToolAndCurationInfo, UnifiedToolEntry } from '../../types.js';
import { getPrimaryVersionBranch } from '../../utils.js';
import {
  mdiAccountGroup,
  mdiCheck,
  mdiDownload,
  mdiHarddisk,
  mdiLayersTriple,
  mdiPlay,
} from '@mdi/js';
import { StoreSubscriber } from '@holochain-open-dev/stores';
import { wrapPathInSvg } from '@holochain-open-dev/elements';
import './library-tool-details.js';
import { LibraryToolDetails } from './library-tool-details.js';
import { libraryStyles } from '../libraryStyles.js';
import { DeveloperCollective } from '@theweave/moss-types';
import { MossDialog } from '../../ui/moss-dialog.js';
import '../../ui/moss-dialog.js';

@localized()
@customElement('installable-tools')
export class InstallableTools extends LitElement {
  @consume({ context: mossStoreContext, subscribe: true })
  mossStore!: MossStore;

  _installedToolGroups = new StoreSubscriber(
    this,
    () => this.mossStore.installedToolGroups,
    () => [this.mossStore],
  );

  _groupProfiles = new StoreSubscriber(
    this,
    () => this.mossStore.allGroupsProfiles,
    () => [this.mossStore],
  );

  @property()
  installableTools: ToolAndCurationInfo[] = []; // Keep for backward compatibility but prefer unifiedTools

  @property()
  unifiedTools: UnifiedToolEntry[] = [];

  @property()
  devCollectives: Record<string, DeveloperCollective> = {};

  @property()
  sortMode: 'releaseDesc' | 'releaseAsc' | 'alphaAsc' | 'alphaDesc' = 'releaseDesc';

  /** Whether the curation lists answered when this list was built. */
  @property()
  libraryReachable = true;

  /** Shows the first game large, above the others. */
  @property({ type: Boolean })
  featured = false;

  @property()
  emptyText = '';

  @state()
  _selectedGroupDnaHash: DnaHashB64 | undefined;

  @query('#library-tool-details-dialog')
  toolDetailsDialog: MossDialog | undefined;

  @query('#tool-details')
  toolDetails: LibraryToolDetails | undefined;

  async firstUpdated() {}

  @state()
  selectedTool: UnifiedToolEntry | undefined;

  /**
   * The developer collective is only known when the Tool came from a curation
   * list that was actually fetched, so a Tool offered from local assets has no
   * link to show.
   */
  renderDeveloperLine(tool: UnifiedToolEntry) {
    const collective = this.devCollectives[tool.toolListUrl];
    if (!collective) return '';
    return html`
      <sl-tooltip content=${msg("Visit developer's website")}>
        <div class="tool-developer">
          <span style="opacity:.4">${msg('by')}</span>
          <a href="${collective.contact.website}">${collective.name}</a>
        </div>
      </sl-tooltip>
    `;
  }

  /**
   * What the Tool list advertises about the Tool: its tags, and whether it
   * offers a unified view. Facts about this computer go in renderStatusRow.
   */
  renderAdvertisedTags(tool: UnifiedToolEntry) {
    const onMyMoss = !!getPrimaryVersionBranch(tool)?.toolInfoAndVersions.crossGroupView;
    if (tool.tags.length === 0 && !onMyMoss) return '';
    return html`
      <div class="row tool-tag-list" style="margin-top:6px">
        ${onMyMoss
          ? html`<sl-tooltip content=${msg('Shows this Tool from all your groups in one view.')}>
              <div class="tool-tag row items-center" style="gap: 4px;">
                <sl-icon .src=${wrapPathInSvg(mdiLayersTriple)}></sl-icon>${msg(
                  'Unified view available',
                )}
              </div>
            </sl-tooltip>`
          : ''}
        ${tool.tags.map((tag) => html`<div class="tool-tag">${tag}</div>`)}
      </div>
    `;
  }

  /** Facts about this computer: whether the Tool is here, and in which of your groups. */
  renderStatusRow(tool: UnifiedToolEntry) {
    const source = this.renderSourceBadge(tool);
    const installed = this.renderInstalledBadge(tool);
    if (!source && !installed) return '';
    return html`<div class="row tool-status-row">${source} ${installed}</div>`;
  }

  /** The groups this Tool is installed in, named in the badge's tooltip. */
  renderInstalledBadge(tool: UnifiedToolEntry) {
    if (this._installedToolGroups.value.status !== 'complete') return '';
    const byTool = this._installedToolGroups.value.value;
    const groups = new Set<DnaHashB64>();
    for (const branch of tool.versionBranches.values()) {
      for (const group of byTool[branch.toolCompatibilityId] ?? []) groups.add(group);
    }
    if (groups.size === 0) return '';
    const profiles =
      this._groupProfiles.value.status === 'complete' ? this._groupProfiles.value.value : undefined;
    const names = Array.from(groups).map(
      (group) => profiles?.get(decodeHashFromBase64(group))?.name ?? msg('Unknown group'),
    );
    const count = groups.size;
    return html`
      <sl-tooltip>
        <div slot="content">${names.map((name) => html`<div>${name}</div>`)}</div>
        <div class="local-badge">
          <sl-icon .src=${wrapPathInSvg(mdiAccountGroup)}></sl-icon>
          <span
            >${count === 1
              ? msg('In 1 of your groups')
              : msg(str`In ${count} of your groups`)}</span
          >
        </div>
      </sl-tooltip>
    `;
  }

  /**
   * Where this copy of the Tool would come from. Rendered in normal flow, well
   * clear of the absolutely positioned classification marker in the card's
   * top-right corner. Saying nothing is the right
   * answer for the ordinary case of a curated Tool that is not here yet; the
   * rest are worth a word, either because installing needs no download or
   * because no curation list vouches for the Tool at all.
   */
  renderSourceBadge(tool: UnifiedToolEntry) {
    // The card offers one branch, so the badge must describe that branch: a
    // Tool whose v1 is here but whose v2 is on offer still needs a download.
    const branch = getPrimaryVersionBranch(tool);
    if (!branch) return '';
    if (branch.onlyOnThisComputer) {
      const why = this.libraryReachable
        ? msg('Offered because it is downloaded on this computer. No curation list offers it.')
        : msg(
            'Offered because it is downloaded on this computer. The tool library is unavailable, so it cannot be checked against a curation list.',
          );
      return html`
        <sl-tooltip content=${why}>
          <div class="local-badge">
            <sl-icon .src=${wrapPathInSvg(mdiHarddisk)}></sl-icon>
            <span>${msg('Only on this computer')}</span>
          </div>
        </sl-tooltip>
      `;
    }
    if (branch.installedOnThisComputer) {
      return html`
        <sl-tooltip content=${msg('Already downloaded, so adding it to a group is quick.')}>
          <div class="local-badge">
            <sl-icon .src=${wrapPathInSvg(mdiHarddisk)}></sl-icon>
            <span>${msg('Downloaded')}</span>
          </div>
        </sl-tooltip>
      `;
    }
    return '';
  }

  private openDetails(tool: UnifiedToolEntry) {
    this.selectedTool = tool;
    this.toolDetailsDialog?.show();
  }

  /** The parties that have this game. Undefined until they are known. */
  private partiesOf(tool: UnifiedToolEntry): DnaHashB64[] | undefined {
    const installed = this._installedToolGroups.value;
    return installed.status === 'complete' ? partiesWithGame(tool, installed.value) : undefined;
  }

  /** Launches a game that a party of mine has, else offers to install it. */
  private renderAction(tool: UnifiedToolEntry) {
    const parties = this.partiesOf(tool) ?? [];
    const launch = parties.length > 0;
    return html`
      <select-group
        play
        .buttonWidth=${'fill'}
        .buttonText=${launch ? msg('Launch') : msg('Install')}
        .icon=${launch
          ? html`<sl-icon .src=${wrapPathInSvg(mdiPlay)}></sl-icon>`
          : html`<sl-icon .src=${wrapPathInSvg(mdiDownload)}></sl-icon>`}
        .onlyGroups=${launch ? parties : undefined}
        @click=${(e: Event) => e.stopPropagation()}
        @group-selected=${(e: CustomEvent<DnaHashB64>) => {
          // The event of the dropdown would reach the dashboard as a click on a group.
          e.stopPropagation();
          this.dispatchEvent(
            launch
              ? new CustomEvent('launch-game', {
                  detail: { tool, groupDnaHash: e.detail },
                  composed: true,
                })
              : new CustomEvent('install-tool-to-group', {
                  detail: {
                    unifiedTool: tool,
                    versionBranch: getPrimaryVersionBranch(tool)!.versionBranch,
                    groupDnaHash: e.detail,
                  },
                  composed: true,
                }),
          );
        }}
      ></select-group>
    `;
  }

  private renderFacts(tool: UnifiedToolEntry) {
    const version = getPrimaryVersionBranch(tool)?.latestVersion.version;
    return [...tool.tags.slice(0, 2), version ? `v${version}` : ''].filter((s) => s).join(' · ');
  }

  private renderFeatured(tool: UnifiedToolEntry) {
    return html`
      <section class="hub-card featured" aria-label=${msg('Newest game')}>
        <game-art layout="side" .src=${tool.icon}></game-art>
        <div class="eyebrow">
          ${msg('Newest release')}${this.devCollectives[tool.toolListUrl]
            ? html` · ${this.devCollectives[tool.toolListUrl].name}`
            : ''}
        </div>
        <button class="featured-title display-font" @click=${() => this.openDetails(tool)}>
          ${tool.title}
        </button>
        <p>${tool.subtitle}</p>
        <div class="game-card-note">${this.renderFacts(tool)}</div>
        <div class="featured-action">${this.renderAction(tool)}</div>
      </section>
    `;
  }

  renderInstallableTool(tool: UnifiedToolEntry) {
    const primaryBranch = getPrimaryVersionBranch(tool);
    if (!primaryBranch) return html``;
    const experimental = primaryBranch.curationInfos[0]?.info.visiblity === 'low';
    return html`
      <article class="hub-card game-card tool">
        <game-art .src=${tool.icon}></game-art>
        <div class="row badges">
          ${experimental ? html`<div class="badge warning">${msg('experimental')}</div>` : ''}
          ${(this.partiesOf(tool)?.length ?? 0) > 0
            ? html`<div class="badge">
                <sl-icon .src=${wrapPathInSvg(mdiCheck)}></sl-icon>${msg('In library')}
              </div>`
            : ''}
        </div>
        <div class="game-card-body">
          <div class="game-card-note">${this.renderFacts(tool)}</div>
          <button class="tool-title game-card-title" @click=${() => this.openDetails(tool)}>
            ${tool.title}
          </button>
          <p class="game-card-note subtitle">${tool.subtitle}</p>
          ${this.renderStatusRow(tool)}
          <div class="card-action">${this.renderAction(tool)}</div>
        </div>
      </article>
    `;
  }

  render() {
    // Use unifiedTools if available, otherwise fall back to installableTools for backward compatibility
    const toolsToRender =
      this.unifiedTools.length > 0
        ? this.unifiedTools
        : this.installableTools.map((tool) => {
            // Convert ToolAndCurationInfo to UnifiedToolEntry for backward compatibility
            const unified: UnifiedToolEntry = {
              toolId: tool.toolInfoAndVersions.id,
              toolListUrl: tool.toolListUrl,
              developerCollectiveId: tool.developerCollectiveId,
              title: tool.toolInfoAndVersions.title,
              subtitle: tool.toolInfoAndVersions.subtitle,
              description: tool.toolInfoAndVersions.description,
              icon: tool.toolInfoAndVersions.icon,
              tags: tool.toolInfoAndVersions.tags,
              curationInfos: tool.curationInfos,
              versionBranches: new Map([
                [
                  tool.toolInfoAndVersions.versionBranch,
                  {
                    versionBranch: tool.toolInfoAndVersions.versionBranch,
                    toolCompatibilityId: tool.toolCompatibilityId,
                    toolInfoAndVersions: tool.toolInfoAndVersions,
                    latestVersion: tool.latestVersion,
                    allVersions: tool.toolInfoAndVersions.versions,
                    curationInfos: tool.curationInfos,
                  },
                ],
              ]),
              deprecation: tool.toolInfoAndVersions.deprecation,
            };
            return unified;
          });

    const nonDeprecatedTools = toolsToRender
      .filter((tool) => {
        const primary = getPrimaryVersionBranch(tool);
        return primary && !primary.toolInfoAndVersions.deprecation;
      })
      .sort((tool_a, tool_b) => {
        const primaryA = getPrimaryVersionBranch(tool_a);
        const primaryB = getPrimaryVersionBranch(tool_b);
        if (!primaryA || !primaryB) return 0;
        // A Tool offered from local assets has an install date standing in for
        // a release date. Ordering the two together would be comparing
        // different things, so those sort last whenever the order is by release.
        if (
          (this.sortMode === 'releaseDesc' || this.sortMode === 'releaseAsc') &&
          !!primaryA.onlyOnThisComputer !== !!primaryB.onlyOnThisComputer
        ) {
          return primaryA.onlyOnThisComputer ? 1 : -1;
        }
        switch (this.sortMode) {
          case 'releaseAsc':
            return primaryA.latestVersion.releasedAt - primaryB.latestVersion.releasedAt;
          case 'alphaAsc':
            return tool_a.title.localeCompare(tool_b.title);
          case 'alphaDesc':
            return tool_b.title.localeCompare(tool_a.title);
          case 'releaseDesc':
          default:
            return primaryB.latestVersion.releasedAt - primaryA.latestVersion.releasedAt;
        }
      });
    return html`
      <moss-dialog id="library-tool-details-dialog" class="library-tool-details-dialog">
        <div slot="header">
          ${this.selectedTool
            ? html`
                ${this.selectedTool.title} ${this.renderDeveloperLine(this.selectedTool)}
                ${this.selectedTool.curationInfos[0]
                  ? html`<div class="tool-developer" style="color: var(--moss-color-text-subtle)">
                      (curator:<a
                        href=${this.selectedTool.curationInfos[0].curator.contact.website}
                      >
                        ${this.selectedTool.curationInfos[0].curator.name}</a
                      >)
                    </div>`
                  : ''}
                ${this.renderAdvertisedTags(this.selectedTool)}
                ${this.renderStatusRow(this.selectedTool)}
              `
            : msg('Unknown Tool')}
        </div>

        <library-tool-details
          slot="content"
          id="tool-details"
          .libraryReachable=${this.libraryReachable}
          .devCollectives=${this.devCollectives}
          .unifiedTool=${this.selectedTool}
          @install-tool-to-group=${() => {
            this.toolDetailsDialog?.hide();
          }}
        ></library-tool-details>
      </moss-dialog>
      ${this.featured && nonDeprecatedTools.length > 0
        ? this.renderFeatured(nonDeprecatedTools[0])
        : ''}
      <slot name="filters"></slot>
      ${nonDeprecatedTools.length === 0
        ? html`
            <div class="hub-card empty">
              ${this.libraryReachable
                ? this.emptyText
                : msg(
                    'The tool library is unavailable, and no Tools are downloaded on this computer yet.',
                  )}
            </div>
          `
        : html`<div class="game-grid">
            ${nonDeprecatedTools.map((tool) => this.renderInstallableTool(tool))}
          </div>`}
    `;
  }

  static styles = [
    libraryStyles,
    css`
      /* This computer's facts about a Tool, kept apart from what its list advertises. */
      .tool-status-row {
        flex-wrap: wrap;
        gap: 6px;
        margin-top: 8px;
      }

      .local-badge {
        /* Inline so the badge is only as wide as its text: it sits beside a
           title in the details dialog and beside the icon on a card, and a
           block-level box would stretch across both. */
        display: inline-flex;
        align-items: center;
        width: fit-content;
        vertical-align: middle;
        gap: 4px;
        padding: 2px 8px;
        border-radius: 10px;
        font-size: 11px;
        background: var(--moss-color-surface-hover);
        color: var(--moss-color-text-muted);
        white-space: nowrap;
      }
      .local-badge sl-icon {
        font-size: 13px;
      }
      :host {
        display: block;
      }
      .featured {
        position: relative;
        isolation: isolate;
        overflow: hidden;
        display: flex;
        flex-direction: column;
        justify-content: flex-end;
        min-height: 350px;
        padding: 32px;
        margin-bottom: 28px;
      }
      .eyebrow {
        font-size: 12px;
        font-weight: 500;
        color: var(--moss-color-accent);
      }
      .featured-title {
        all: unset;
        font-family: 'Space Grotesk Variable', 'Inter Variable', sans-serif;
        letter-spacing: -0.03em;
        font-size: 36px;
        font-weight: 700;
        margin: 6px 0;
        cursor: pointer;
        width: fit-content;
        max-width: 100%;
        overflow-wrap: anywhere;
      }
      .featured p {
        max-width: 560px;
        margin: 4px 0 14px;
        font-size: 15px;
        line-height: 1.6;
      }
      .featured-action {
        width: 180px;
        margin-top: 18px;
      }
      .tool-title {
        all: unset;
        display: block;
        font-family: 'Space Grotesk Variable', 'Inter Variable', sans-serif;
        letter-spacing: -0.025em;
        font-size: 20px;
        font-weight: 700;
        margin: 4px 0;
        cursor: pointer;
      }
      .tool-title:hover,
      .featured-title:hover {
        color: var(--moss-color-accent);
      }
      .tool-title:focus-visible,
      .featured-title:focus-visible {
        outline: 2px solid var(--moss-color-accent);
        border-radius: 4px;
      }
      .subtitle {
        margin: 0;
        line-height: 1.6;
        display: -webkit-box;
        -webkit-line-clamp: 2;
        -webkit-box-orient: vertical;
        overflow: hidden;
      }
      .card-action {
        margin-top: 14px;
        padding-top: 14px;
        border-top: 1px solid var(--moss-color-border);
      }
      .badges {
        position: absolute;
        top: 12px;
        right: 12px;
        gap: 6px;
      }
      .badge {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        padding: 4px 9px;
        border-radius: 8px;
        border: 1px solid var(--moss-color-border);
        font-size: 11px;
        font-weight: 500;
        background: color-mix(in srgb, var(--moss-color-app-bg) 80%, transparent);
      }
      .badge sl-icon {
        color: var(--moss-color-accent);
      }
      .badge.warning {
        color: var(--moss-color-warning);
      }
      .empty {
        padding: 48px 20px;
        text-align: center;
        color: var(--moss-color-text-muted);
      }
    `,
    mossStyles,
    hubStyles,
  ];
}
