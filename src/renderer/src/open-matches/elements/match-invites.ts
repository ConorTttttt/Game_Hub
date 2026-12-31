import { consume } from '@lit/context';
import { localized, msg, str } from '@lit/localize';
import { StoreSubscriber } from '@holochain-open-dev/stores';
import { notifyError } from '@holochain-open-dev/elements';
import { css, html, LitElement, nothing } from 'lit';
import { customElement } from 'lit/decorators.js';

import { mossStoreContext } from '../../context.js';
import type { MossStore } from '../../moss-store.js';
import { hubStyles, mossStyles } from '../../shared-styles.js';
import type { OnlinePlayer } from '../../lobby/lobby-view.js';

/** Friends and clan members who are here, to ask them into the match that I host. */
@localized()
@customElement('match-invites')
export class MatchInvites extends LitElement {
  @consume({ context: mossStoreContext, subscribe: true })
  private _mossStore!: MossStore;

  private _matches = new StoreSubscriber(
    this,
    () => this._mossStore.openMatches.state,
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

  private async invite(players: OnlinePlayer[]) {
    try {
      const { openMatches } = this._mossStore;
      await Promise.all(players.map((p) => openMatches.invite(p.agent, p.nickname)));
    } catch (e) {
      console.error('[open matches]', e);
      notifyError(msg('The invitation could not be sent.'));
    }
  }

  render() {
    const { hosting } = this._matches.value;
    if (!hosting) return nothing;
    const guests = new Set(hosting.guests.map((g) => g.agent));
    const inClan = new Set(this._clans.value.clan ? this._mossStore.clans.mates() : []);
    const { settings, online } = this._lobby.value;
    const friends = new Set(
      settings.friends.filter((f) => f.state === 'friends').map((f) => f.agent),
    );
    const here = online.filter(
      ({ agent }) => !guests.has(agent) && (friends.has(agent) || inClan.has(agent)),
    );
    const invitation = (p: OnlinePlayer) => hosting.invited.find((i) => i.agent === p.agent);
    const clan = here.filter((p) => inClan.has(p.agent) && !invitation(p));
    return html`
      <h3 class="hub-heading">${msg('Invite')}</h3>
      ${here.length === 0
        ? html`<p class="game-card-note">
            ${msg('No friend or clan member is online at the moment.')}
          </p>`
        : html`<ul>
            ${here.map((player) => {
              const name = this._mask.value(player.nickname);
              const invited = invitation(player);
              return html`<li>
                <strong>${name}</strong>
                ${inClan.has(player.agent)
                  ? html`<span class="game-card-note">${msg('Clan')}</span>`
                  : nothing}
                ${invited?.declined
                  ? html`<span class="game-card-note">${msg('Not this time')}</span>`
                  : nothing}
                ${invited && !invited.declined
                  ? html`<span class="game-card-note">${msg('Invited')}</span>`
                  : html`<button
                      class="hub-outline-button"
                      aria-label=${msg(str`Invite ${name} to the match`)}
                      @click=${() => this.invite([player])}
                    >
                      ${invited ? msg('Ask again') : msg('Invite')}
                    </button>`}
              </li>`;
            })}
          </ul>`}
      ${clan.length > 1
        ? html`<button class="hub-outline-button all" @click=${() => this.invite(clan)}>
            ${msg(str`Invite the clan (${clan.length} online)`)}
          </button>`
        : nothing}
    `;
  }

  static styles = [
    mossStyles,
    hubStyles,
    css`
      h3.hub-heading {
        margin: 20px 0 8px;
        font-size: 14px;
      }
      p {
        margin: 0;
      }
      ul {
        display: flex;
        flex-direction: column;
        gap: 8px;
        list-style: none;
        margin: 0;
        padding: 0;
        max-height: 260px;
        overflow-y: auto;
      }
      li {
        box-sizing: border-box;
        display: flex;
        align-items: center;
        gap: 12px;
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
      .all {
        margin-top: 8px;
      }
    `,
  ];
}
