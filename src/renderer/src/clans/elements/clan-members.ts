import { consume } from '@lit/context';
import { localized, msg, str } from '@lit/localize';
import { StoreSubscriber } from '@holochain-open-dev/stores';
import { notifyError } from '@holochain-open-dev/elements';
import { css, html, LitElement, nothing } from 'lit';
import { customElement, query, state } from 'lit/decorators.js';

import { mossStoreContext } from '../../context.js';
import type { MossStore } from '../../moss-store.js';
import { hubStyles, mossStyles } from '../../shared-styles.js';
import '../../ui/moss-dialog.js';
import type { MossDialog } from '../../ui/moss-dialog.js';
import type { ClanMember, ClanRole, Straggler } from '../clan-store.js';

/** What the leader is about to do, which moves the clan. */
type Move = { kind: 'remove' | 'demote'; member: ClanMember };

function roleTitle(role: ClanRole): string {
  switch (role) {
    case 'leader':
      return msg('Leader');
    case 'officer':
      return msg('Officer');
    case 'member':
      return msg('Member');
  }
}

/** Who is in my clan and who is here now. The leader also manages the clan here. */
@localized()
@customElement('clan-members')
export class ClanMembers extends LitElement {
  @consume({ context: mossStoreContext, subscribe: true })
  private _mossStore!: MossStore;

  private _clans = new StoreSubscriber(
    this,
    () => this._mossStore.clans.state,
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

  @query('moss-dialog')
  private _dialog!: MossDialog;

  @state()
  private _move: Move | undefined;

  private async run(action: () => Promise<void>) {
    try {
      await action();
    } catch (e) {
      console.error('[clan]', e);
      notifyError(msg('That did not work. Try again in a moment.'));
    }
  }

  private confirmMove(move: Move) {
    this._move = move;
    this._dialog.show();
  }

  private async doMove() {
    this._dialog.hide();
    const { kind, member } = this._move!;
    await this.run(() => this._mossStore.clans[kind](member.agent));
  }

  private renderActions(member: ClanMember) {
    const name = this._mask.value(member.nickname);
    const busy = !!this._clans.value.busy;
    return html`
      ${member.role === 'officer'
        ? html`<button
            class="hub-outline-button"
            ?disabled=${busy}
            aria-label=${msg(str`Make ${name} a member again`)}
            @click=${() => this.confirmMove({ kind: 'demote', member })}
          >
            ${msg('Make member')}
          </button>`
        : html`<button
            class="hub-outline-button"
            ?disabled=${busy}
            aria-label=${msg(str`Make ${name} an officer`)}
            @click=${() => this.run(() => this._mossStore.clans.appoint(member.agent))}
          >
            ${msg('Make officer')}
          </button>`}
      <button
        class="hub-outline-button"
        ?disabled=${busy}
        aria-label=${msg(str`Remove ${name}`)}
        @click=${() => this.confirmMove({ kind: 'remove', member })}
      >
        ${msg('Remove')}
      </button>
    `;
  }

  private renderMember(member: ClanMember, leading: boolean) {
    const { online, status } = this._lobby.value;
    const mine = member.agent === this._clans.value.settings.mine?.member;
    const player = online.find((p) => p.agent === member.lobbyKey);
    const here = mine ? status === 'on' : !!player;
    const presence = mine
      ? msg('You')
      : player
        ? player.away
          ? msg('Away')
          : msg('Online')
        : status === 'on'
          ? msg('Offline')
          : '';
    return html`
      <li class="hub-card member">
        <span class="dot ${here ? (player?.away ? 'away' : 'here') : ''}"></span>
        <div class="text">
          <strong>${this._mask.value(member.nickname)}</strong>
          <span class="game-card-note"
            >${[roleTitle(member.role), presence].filter((s) => s).join(' · ')}</span
          >
        </div>
        ${leading && !mine ? this.renderActions(member) : nothing}
      </li>
    `;
  }

  private renderStraggler({ lobbyKey, nickname }: Straggler) {
    const name = this._mask.value(nickname);
    return html`
      <li class="hub-card member">
        <span class="dot"></span>
        <div class="text">
          <strong>${name}</strong>
          <span class="game-card-note"
            >${msg('Comes along once both of you are online at the same time')}</span
          >
        </div>
        <button
          class="hub-outline-button"
          aria-label=${msg(str`Remove ${name}`)}
          @click=${() => this.run(async () => this._mossStore.clans.removeStraggler(lobbyKey))}
        >
          ${msg('Remove')}
        </button>
      </li>
    `;
  }

  private renderDialog() {
    // One dialog for every question: show() needs the element that is on the page already.
    return html`
      <moss-dialog width="480px" contentPadding="32px 40px">
        ${this._move ? this.renderQuestion(this._move) : nothing}
      </moss-dialog>
    `;
  }

  private renderQuestion({ kind, member }: Move) {
    const name = this._mask.value(member.nickname);
    const remove = kind === 'remove';
    return html`
      <span slot="header"
        >${remove ? msg(str`Remove ${name}?`) : msg(str`Take the officer role from ${name}?`)}</span
      >
      <div slot="content">
        <p>
          ${remove
            ? msg(
                str`The clan moves to a new private network, so ${name} sees nothing that happens in it from now on. What ${name} has seen so far cannot be taken back.`,
              )
            : msg(
                str`The clan moves to a new private network, in which ${name} can no longer let players in.`,
              )}
        </p>
        <p>${msg('All other members come along by themselves when you are both online.')}</p>
        <button class="moss-button" @click=${() => this.doMove()}>
          ${remove ? msg('Remove') : msg('Make member')}
        </button>
      </div>
    `;
  }

  render() {
    const { clan, settings } = this._clans.value;
    if (!clan) return nothing;
    const leading = clan.leader === settings.mine?.member && clan.info?.status === 'open';
    return html`
      <ul>
        ${clan.members.map((member) => this.renderMember(member, leading))}
        ${leading ? settings.stragglers.map((s) => this.renderStraggler(s)) : nothing}
      </ul>
      ${this.renderDialog()}
    `;
  }

  static styles = [
    mossStyles,
    hubStyles,
    css`
      ul {
        list-style: none;
        margin: 12px 0 0;
        padding: 0;
      }
      .member {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 10px;
        min-height: 60px;
        padding: 8px 14px;
        margin-bottom: 8px;
      }
      .dot {
        flex: 0 0 auto;
        width: 9px;
        height: 9px;
        border-radius: 50%;
        background: var(--moss-color-border);
      }
      .dot.here {
        background: var(--moss-color-success);
      }
      .dot.away {
        background: var(--moss-color-warning);
      }
      .text {
        display: flex;
        flex-direction: column;
        flex: 1;
        min-width: 100px;
        gap: 2px;
        font-size: 14px;
        overflow-wrap: anywhere;
      }
      p {
        margin: 0 0 16px;
        font-size: 14px;
        line-height: 1.5;
      }
      button[disabled] {
        opacity: 0.5;
      }
    `,
  ];
}
