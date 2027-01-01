import { css } from 'lit';

/** The building blocks of the hub's pages: side panel, top bar, sections and game cards. */
export const hubStyles = css`
  .display-font {
    font-family: 'Space Grotesk Variable', 'Inter Variable', sans-serif;
    letter-spacing: -0.025em;
  }

  .hub-panel {
    display: flex;
    flex-direction: column;
    flex: 0 0 auto;
    box-sizing: border-box;
    width: 264px;
    min-height: 0;
    background: var(--moss-color-surface);
    color: var(--moss-color-text);
    border-right: 1px solid var(--moss-color-border);
  }

  .hub-bar {
    display: flex;
    align-items: center;
    flex: 0 0 auto;
    box-sizing: border-box;
    height: 56px;
    gap: 12px;
    padding: 0 20px;
    border-bottom: 1px solid var(--moss-color-border);
    color: var(--moss-color-text);
  }

  .hub-bar-title {
    font-family: 'Space Grotesk Variable', 'Inter Variable', sans-serif;
    letter-spacing: -0.025em;
    flex: 0 1 auto;
    font-size: 16px;
    font-weight: 700;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .hub-bar-note {
    flex: 0 0 auto;
    font-size: 12px;
    color: var(--moss-color-text-muted);
    white-space: nowrap;
  }

  .hub-section-title {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0 8px;
    margin: 20px 0 8px;
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--moss-color-text-muted);
  }

  .hub-nav-item {
    all: unset;
    box-sizing: border-box;
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    min-height: 36px;
    padding: 4px 10px;
    margin: 2px 0;
    border-radius: 8px;
    font-size: 14px;
    font-weight: 500;
    color: var(--moss-color-text);
    cursor: pointer;
  }
  .hub-nav-item sl-icon {
    font-size: 17px;
    color: var(--moss-color-text-muted);
  }
  .hub-nav-item .count {
    margin-left: auto;
    font-size: 12px;
    color: var(--moss-color-text-muted);
  }
  .hub-nav-item .count.unread {
    min-width: 10px;
    padding: 1px 5px;
    border-radius: 9px;
    text-align: center;
    font-weight: 600;
    color: var(--moss-color-text-on-accent);
    background: var(--moss-color-accent);
  }
  .hub-nav-item:hover {
    background: color-mix(in srgb, var(--moss-color-nav-selected) 55%, transparent);
  }
  .hub-nav-item.selected {
    background: var(--moss-color-nav-selected);
  }
  .hub-nav-item.selected sl-icon {
    color: var(--moss-color-accent);
  }
  .hub-nav-item:focus-visible,
  .hub-outline-button:focus-visible,
  .hub-pill:focus-visible {
    outline: 2px solid var(--moss-color-accent);
  }

  .hub-outline-button {
    all: unset;
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    gap: 8px;
    height: 34px;
    padding: 0 12px;
    border: 1px solid var(--moss-color-border);
    border-radius: 8px;
    font-size: 12px;
    font-weight: 500;
    white-space: nowrap;
    color: var(--moss-color-text);
    cursor: pointer;
  }
  .hub-outline-button:hover {
    background: var(--moss-color-surface-hover);
  }

  .hub-quick-jump {
    flex: 0 1 290px;
    min-width: 40px;
    overflow: hidden;
    margin: 0 auto;
    border-radius: 999px;
    background: var(--moss-color-surface);
    color: var(--moss-color-text-muted);
  }
  .hub-quick-jump sl-icon {
    color: var(--moss-color-accent);
    flex: 0 0 auto;
  }

  .hub-pill {
    all: unset;
    padding: 6px 16px;
    border: 1px solid var(--moss-color-border);
    border-radius: 999px;
    font-size: 12px;
    font-weight: 500;
    color: var(--moss-color-text);
    background: var(--moss-color-surface);
    cursor: pointer;
  }
  .hub-pill:hover {
    background: var(--moss-color-surface-hover);
  }
  .hub-pill.selected {
    border-color: transparent;
    background: var(--moss-color-accent);
    color: var(--moss-color-text-on-accent);
  }

  .hub-card {
    box-sizing: border-box;
    border: 1px solid var(--moss-color-border);
    border-radius: 16px;
    background: var(--moss-color-surface);
    color: var(--moss-color-text);
  }

  .hub-heading {
    font-family: 'Space Grotesk Variable', 'Inter Variable', sans-serif;
    letter-spacing: -0.025em;
    font-size: 18px;
    font-weight: 700;
    margin: 0;
  }

  /* A game as a tall card: its artwork fades into the text at the bottom. */
  .game-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(250px, 1fr));
    gap: 20px;
  }
  .game-card {
    position: relative;
    display: flex;
    flex-direction: column;
    justify-content: flex-end;
    min-height: 380px;
    overflow: hidden;
    isolation: isolate;
  }
  /* An open menu of this card lies above the cards that follow. */
  .game-card:focus-within {
    z-index: 1;
  }
  .game-card-body {
    padding: 20px;
  }
  .game-card-title {
    font-family: 'Space Grotesk Variable', 'Inter Variable', sans-serif;
    letter-spacing: -0.025em;
    font-size: 20px;
    font-weight: 700;
    margin: 4px 0;
    overflow-wrap: anywhere;
  }
  .game-card-note {
    font-size: 12px;
    color: var(--moss-color-text-muted);
  }
`;
