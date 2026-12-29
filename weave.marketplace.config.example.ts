// Dev config that launches Moss with the collectables marketplace Tool, for
// trying out listing and swapping between two agents.
//
// Prereqs: a sibling checkout of the hNFT repo with its .webhapp built:
//   cd ../hNFT && nix develop --command npm run build:webhapp
//
// Set HNFT_DIR to point at a different checkout. Pass it as an absolute path:
// Electron resolves relative paths against the physical working directory, so a
// symlinked checkout makes `..` land somewhere else.

import * as path from 'node:path';

import { defineConfig } from './cli/defineConfig';

const HNFT_DIR = path.resolve(process.env.HNFT_DIR ?? '../hNFT');

export default defineConfig({
  toolCurations: [],
  groups: [
    {
      name: 'Game Hub',
      networkSeed: 'game-hub-marketplace-dev-71c4',
      icon: { type: 'filesystem', path: `${HNFT_DIR}/ui/icon.png` },
      creatingAgent: { agentIdx: 1, agentProfile: { nickname: 'Gaston' } },
      joiningAgents: [{ agentIdx: 2, agentProfile: { nickname: 'Marsupilami' } }],
      tools: [
        {
          name: 'Collectables Market',
          instanceName: 'Collectables Market',
          registeringAgent: 1,
          joiningAgents: [2],
          properties: { nft: { name: 'Game Collectables', symbol: 'LOOT' } },
        },
      ],
    },
  ],
  tools: [
    {
      name: 'Collectables Market',
      subtitle: 'Collect and swap',
      description: 'Collect in-game items and swap them with other members of your group.',
      icon: { type: 'filesystem', path: `${HNFT_DIR}/ui/icon.png` },
      source: {
        type: 'filesystem',
        path: `${HNFT_DIR}/workdir/p2p_art_marketplace.webhapp`,
      },
    },
  ],
});
