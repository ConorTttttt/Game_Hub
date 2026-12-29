import { css, html, LitElement } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';

/** Pictures at least this much wider than high are artwork, not icons. */
const WIDE = 1.3;

/**
 * The artwork behind a game. A wide picture fills the area. An icon fills it out
 * of focus, and stands in it once more in focus.
 */
@customElement('game-art')
export class GameArt extends LitElement {
  @property()
  src: string | undefined;

  /** `side` keeps the left free for a headline. */
  @property({ reflect: true })
  layout: 'top' | 'side' = 'top';

  @state()
  private _wide = false;

  private measure(e: Event) {
    const { naturalWidth, naturalHeight } = e.target as HTMLImageElement;
    this._wide = naturalWidth >= naturalHeight * WIDE;
  }

  render() {
    return html`
      ${this.src
        ? html`<img
              class=${this._wide ? 'cover' : 'backdrop'}
              src=${this.src}
              alt=""
              @load=${(e: Event) => this.measure(e)}
            />
            ${this._wide ? '' : html`<img class="icon" src=${this.src} alt="" />`}`
        : ''}
      <div class="fade"></div>
    `;
  }

  static styles = css`
    :host {
      position: absolute;
      inset: 0;
      z-index: -1;
      overflow: hidden;
      background: linear-gradient(
        160deg,
        var(--moss-color-accent-subtle),
        var(--moss-color-surface)
      );
    }
    .cover {
      position: absolute;
      width: 100%;
      height: 100%;
      object-fit: cover;
    }
    .backdrop {
      position: absolute;
      inset: -20%;
      width: 140%;
      height: 140%;
      object-fit: cover;
      filter: blur(36px) saturate(1.3);
      opacity: 0.55;
    }
    .icon {
      position: absolute;
      top: 44px;
      left: 50%;
      width: 112px;
      height: 112px;
      transform: translateX(-50%);
      object-fit: contain;
      border-radius: 24px;
    }
    .fade {
      position: absolute;
      inset: 0;
      background: linear-gradient(
        to top,
        color-mix(in srgb, var(--moss-color-surface) 96%, transparent) 38%,
        transparent
      );
    }
    :host([layout='side']) .icon {
      top: 50%;
      left: auto;
      right: 9%;
      width: 176px;
      height: 176px;
      transform: translateY(-50%);
      border-radius: 36px;
    }
    :host([layout='side']) .fade {
      background: linear-gradient(to right, var(--moss-color-surface) 25%, transparent);
    }
    @media (max-width: 1000px) {
      :host([layout='side']) .icon {
        display: none;
      }
    }
  `;
}
