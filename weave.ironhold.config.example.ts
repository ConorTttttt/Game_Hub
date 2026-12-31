// Dev config that launches two hubs with Operation Ironhold installed, to play
// a match over the realtime (MoQ) service on one computer.
//
// Prereqs:
//   - `cargo build --release` in services/realtime-helper
//   - `yarn build:example-applet` (the game borrows its DNA)
//   - Sibling checkout: ../Operation_Ironhold on the branch feat/game-hub, packed
//     with `node tools/build-hub.mjs <this folder>` in its game folder.
//
// Set IRONHOLD_DIR to the absolute path of the game folder if it is elsewhere.

import * as path from 'node:path';

import { defineConfig } from './cli/defineConfig';

const IRONHOLD_DIR = path.resolve(
  process.env.IRONHOLD_DIR ?? '../Operation_Ironhold/operation-ironhold-phase4-4/ironhold',
);
const icon = { type: 'filesystem', path: './example/ui/icon.png' } as const;

export default defineConfig({
  toolCurations: [],
  groups: [
    {
      name: 'Ironhold',
      networkSeed: 'ironhold-moq-trial-3f1c',
      icon,
      creatingAgent: { agentIdx: 1, agentProfile: { nickname: 'Ada', avatar: icon } },
      joiningAgents: [{ agentIdx: 2, agentProfile: { nickname: 'Bo', avatar: icon } }],
      tools: [
        {
          name: 'Operation Ironhold',
          instanceName: 'Operation Ironhold',
          registeringAgent: 1,
          joiningAgents: [2],
        },
      ],
    },
  ],
  tools: [
    {
      name: 'Operation Ironhold',
      subtitle: '3D shooter',
      description: 'Two players, over a direct connection.',
      icon,
      source: { type: 'filesystem', path: `${IRONHOLD_DIR}/dist-hub/ironhold.webhapp` },
    },
  ],
});
