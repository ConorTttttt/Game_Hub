import { DnaHashB64, encodeHashToBase64 } from '@holochain/client';
import { consume } from '@lit/context';
import { localized, msg } from '@lit/localize';
import { css, html, LitElement, type TemplateResult } from 'lit';
import { customElement, property, query, state } from 'lit/decorators.js';
import { StoreSubscriber } from '@holochain-open-dev/stores';

import '@holochain-open-dev/elements/dist/elements/display-error.js';
import '@shoelace-style/shoelace/dist/components/alert/alert.js';
import '@shoelace-style/shoelace/dist/components/dropdown/dropdown.js';
import '@shoelace-style/shoelace/dist/components/option/option.js';
import '@shoelace-style/shoelace/dist/components/button/button.js';
import '@shoelace-style/shoelace/dist/components/spinner/spinner.js';
import SlDropdown from '@shoelace-style/shoelace/dist/components/dropdown/dropdown.js';

import { mossStoreContext } from '../../../context.js';
import { MossStore } from '../../../moss-store.js';
import { mossStyles } from '../../../shared-styles.js';
import { installToolIcon } from '../../../ui/icons.js';

@localized()
@customElement('select-group')
export class SelectGroup extends LitElement {
  @consume({ context: mossStoreContext })
  _mossStore!: MossStore;

  _groups = new StoreSubscriber(
    this,
    () => this._mossStore.allGroupsProfiles,
    () => [this._mossStore],
  );

  show() {
    this._selectedGroupDnaHash = undefined;
    // if (this._groupSelector) {
    //   this._groupSelector.value = '';
    // }
    this._groupSelector.show();
  }

  hide() {
    this._selectedGroupDnaHash = undefined;
    // if (this._groupSelector) {
    //   this._groupSelector.value = '';
    // }
    this._groupSelector.hide();
  }

  @state()
  _selectedGroupDnaHash: DnaHashB64 | undefined;

  @property({ type: String })
  /** `fill` takes the width of this element, so a container can size the button. */
  buttonWidth: 'auto' | 'fixed' | 'fill' = 'fixed';

  @property({ type: String })
  buttonText: string | undefined;

  /** Green, for starting and adding games. */
  @property({ type: Boolean })
  play = false;

  /** Offers these groups only. With a single one, the button picks it without a menu. */
  @property({ attribute: false })
  onlyGroups: DnaHashB64[] | undefined;

  @property({ attribute: false })
  icon: TemplateResult = installToolIcon(20);

  private select(group: DnaHashB64) {
    this._selectedGroupDnaHash = group;
    this.dispatchEvent(
      new CustomEvent('group-selected', { detail: group, bubbles: true, composed: true }),
    );
  }

  private renderButtonContent() {
    return html`
      <div class="row center-content">
        ${this.icon}
        <div style="margin-left: 10px;">${this.buttonText || msg('Add to Group')}</div>
      </div>
    `;
  }

  @query('#group-selector')
  _groupSelector!: SlDropdown;

  render() {
    switch (this._groups.value.status) {
      case 'pending':
        return html`<div class="row center-content" style="flex: 1">
          <sl-spinner style="font-size: 2rem"></sl-spinner>
        </div>`;
      case 'complete':
        const groups = Array.from(this._groups.value.value.entries()).filter(
          ([hash]) => !this.onlyGroups || this.onlyGroups.includes(encodeHashToBase64(hash)),
        );
        const buttonClass = this.play ? 'moss-button-play' : 'install-button moss-button';
        if (this.onlyGroups?.length === 1) {
          const [group] = this.onlyGroups;
          return html`<button
            class=${buttonClass}
            style="width: 100%;"
            @click=${(e: Event) => {
              e.stopPropagation();
              this.select(group);
            }}
          >
            ${this.renderButtonContent()}
          </button>`;
        }

        if (groups.length === 0) {
          return html`<div class="no-groups-note">
            ${msg('You need to create or join a Group before you can add Tools.')}
          </div>`;
        }

        let customGroupOrder = this._mossStore.persistedStore.groupOrder.value();

        return html`
          <sl-dropdown
            id="group-selector"
            .placeholder=${msg('Select Group')}
            name="groupDnaHash"
            style="${this.play ? '' : 'margin-top: 16px; margin-bottom: 20px;'}${this
              .buttonWidth === 'fixed'
              ? 'width:263px'
              : this.buttonWidth === 'fill'
                ? 'display: block; width: 100%'
                : ''}"
            @click=${(e) => e.stopPropagation()}
            @sl-select=${(e: CustomEvent) => this.select(e.detail.item.value)}
            placement="bottom"
            hoist
            required
          >
            <button
              slot="trigger"
              class=${buttonClass}
              style="width:${this.buttonWidth === 'auto' ? 'auto' : '100%'};${this.buttonWidth ===
              'fill'
                ? 'box-sizing: border-box'
                : ''}"
            >
              ${this.renderButtonContent()}
            </button>
            <sl-menu>
              ${groups
                .sort(
                  ([a_hash, _a], [b_hash, _b]) =>
                    customGroupOrder!.indexOf(encodeHashToBase64(a_hash)) -
                    customGroupOrder!.indexOf(encodeHashToBase64(b_hash)),
                )
                .map(
                  ([groupDnaHash, groupProfile]) => html`
                    <sl-menu-item value=${encodeHashToBase64(groupDnaHash)}>
                      <img
                        slot="prefix"
                        .src=${groupProfile?.icon_src}
                        alt="${groupProfile?.name}"
                        style="height: 28px; width: 28px"
                      />${groupProfile?.name}</sl-menu-item
                    >
                  `,
                )}
            </sl-menu>
          </sl-dropdown>
        `;

      case 'error':
        return html`<display-error
          .headline=${msg('Error fetching your groups')}
          .error=${this._groups.value.error}
        ></display-error>`;
    }
  }

  static styles = [
    mossStyles,
    css`
      .no-groups-note {
        font-weight: 600;
        font-size: 13px;
        line-height: 16px;
        text-align: center;
        padding: 4px 8px;
      }
      sl-menu {
        min-width: 200px;
        padding: 6px;
        border: 1px solid var(--moss-color-border);
        border-radius: 12px;
        background: var(--moss-color-surface-raised);
      }
      sl-menu-item::part(base) {
        border-radius: 8px;
        font-size: 14px;
        color: var(--moss-color-text);
      }
      sl-menu-item::part(base):hover {
        background: var(--moss-color-button-bg);
        color: var(--moss-color-text-on-accent);
      }
      sl-menu-item img {
        margin-right: 10px;
        border-radius: 8px;
        object-fit: cover;
      }
    `,
  ];
}
