import { DEFAULT_PRODUCTION_TOOL_CURATION_CONFIGS } from './curation-configs.js';
import { toolLibraryFetch } from './library-fetch.js';

/**
 * Reads a file that is next to the games of Game Hub. Other lists that a player adds to
 * the store have no say in what it contains.
 */
export async function fetchGamesFile(name: string): Promise<unknown> {
  const override = await window.electronAPI.getToolCurationOverride();
  const games = override || DEFAULT_PRODUCTION_TOOL_CURATION_CONFIGS[0].url;
  const response = await toolLibraryFetch.fetch(new URL(name, games).href, { cache: 'no-cache' });
  if (!response.ok) throw new Error(`The server answered ${response.status}.`);
  return response.json();
}
