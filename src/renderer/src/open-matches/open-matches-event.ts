export const OPEN_MATCHES_PAGE_EVENT = 'show-open-matches';

/** Shows the page with the match that I host or join, wherever I am. */
export function showOpenMatches() {
  window.dispatchEvent(new CustomEvent(OPEN_MATCHES_PAGE_EVENT));
}
