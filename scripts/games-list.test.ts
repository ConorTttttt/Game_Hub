import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { DeveloperCollectiveToolList, ToolCurations } from '@theweave/moss-types';
import { GAMES_DIR, GAMES_URL } from './games-list.mjs';

const MOSS_LIST_URL = 'https://lightningrodlabs.org/weave-tool-curation/0.16/tool-list-0.16.json';

const read = <T>(url: string): T => JSON.parse(fs.readFileSync(localFile(url), 'utf8')) as T;

function localFile(url: string): string {
  expect(url.startsWith(`${GAMES_URL}/`), url).toBe(true);
  return path.join(GAMES_DIR, url.slice(GAMES_URL.length + 1));
}

describe('the games list', () => {
  const curations = read<ToolCurations>(`${GAMES_URL}/curations-0.16.json`);
  const curated = curations.curationLists.default.tools;
  const ours = curated.filter((entry) => entry.toolListUrl.startsWith(`${GAMES_URL}/`));
  const byOthers = curated.filter((entry) => !ours.includes(entry));

  it('is one of the lists that the store reads by default', () => {
    // Read as text, because the module needs a browser.
    const source = fs.readFileSync('src/renderer/src/tool-library/fetch-unified-tools.ts', 'utf8');
    const defaults = /DEFAULT_PRODUCTION_TOOL_CURATION_CONFIGS[^=]*= \[([\s\S]*?)\n\];/.exec(
      source,
    );
    expect(defaults?.[1]).toContain(`${GAMES_URL}/curations-0.16.json`);
  });

  it.each(ours)('offers $toolId with a cover and files that match', async (entry) => {
    const { validateHappOrWebhapp } = await import('@lightningrodlabs/we-rust-utils');
    const list = read<DeveloperCollectiveToolList>(entry.toolListUrl);
    const game = list.tools.find(
      (tool) => tool.id === entry.toolId && tool.versionBranch === entry.versionBranch,
    );
    expect(game).toBeDefined();
    expect(fs.existsSync(localFile(game!.icon))).toBe(true);
    expect(game!.versions.length).toBeGreaterThan(0);
    for (const version of game!.versions) {
      const bytes = fs.readFileSync(localFile(version.url));
      expect(await validateHappOrWebhapp(Array.from(bytes))).toMatchObject(version.hashes);
    }
    expect(new Set(game!.versions.map((v) => v.hashes.happSha256)).size).toBe(1);
  });

  // The store shows a game once per list that it finds it in, so a game from Moss's list has
  // to be named by the address that Moss itself uses.
  it.each(byOthers)('takes $toolId from the list that Moss publishes', (entry) => {
    expect(entry.toolListUrl).toBe(MOSS_LIST_URL);
    expect(entry.tags.length).toBeGreaterThan(0);
  });
});
