import type { ToolCurationConfig } from '@theweave/moss-types';

/** What the store offers unless the user picked other lists: the games of Game Hub. */
export const DEFAULT_PRODUCTION_TOOL_CURATION_CONFIGS: ToolCurationConfig[] = [
  {
    url: 'https://raw.githubusercontent.com/ConorTttttt/Game_Hub/test/livestream-installer/games/curations-0.16.json',
    useLists: ['default'],
  },
];

/**
 * Where to look up things that a party can have without the store offering them. The list
 * of the Moss team has the themes, and describes the work tools that a party installed or
 * brings along in an import.
 */
export const DEFAULT_LOOKUP_CURATION_CONFIGS: ToolCurationConfig[] = [
  ...DEFAULT_PRODUCTION_TOOL_CURATION_CONFIGS,
  {
    url: 'https://lightningrodlabs.org/weave-tool-curation/0.16/curations-0.16.json',
    useLists: ['default'],
  },
];
