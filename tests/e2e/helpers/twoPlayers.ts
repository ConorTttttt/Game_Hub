import type { Page } from '@playwright/test';

import { launchMoss, type LaunchedMoss } from '../fixtures/moss';
import { waitForState } from './bootToReady';
import {
  createGroupFromMainDashboard,
  enterSpace,
  getCurrentGroupInviteLink,
  joinGroupByInviteLink,
} from './groups';
import { allowRealtime } from './realtimeGame';
import { expectPeerCount, installToolFromLibrary, openToolInGroup } from './tools';

export const NETWORK_TIMEOUT = 120_000;

/** Two hubs in one party, with the game installed and open in both. */
export async function twoPlayersInGame(
  opts: {
    profile: string;
    title: string;
    bootstrap: string;
    curationUrl: string;
    extraArgs?: string[];
  },
  /** Gets each hub as it starts, so that the test can close it after a failure. */
  started: LaunchedMoss[],
): Promise<[LaunchedMoss, LaunchedMoss]> {
  const launch = async (name: string): Promise<LaunchedMoss> => {
    const moss = await launchMoss({
      profileName: `pw-${opts.profile}-${name}-${Date.now()}`,
      bootstrap: opts.bootstrap,
      toolCurationUrl: opts.curationUrl,
      extraArgs: opts.extraArgs,
    });
    started.push(moss);
    await waitForState(moss.mainWindow, ['Running']);
    await allowRealtime(moss);
    return moss;
  };
  const [a, b] = await Promise.all([launch('ada'), launch('bo')]);
  const [pageA, pageB]: Page[] = [a.mainWindow, b.mainWindow];
  await createGroupFromMainDashboard(pageA, { name: 'Harbour' });
  await enterSpace(pageA, 'Ada');
  const invite = await getCurrentGroupInviteLink(pageA);
  await installToolFromLibrary(pageA, { toolName: opts.title, groupName: 'Harbour' });
  await openToolInGroup(pageA, opts.title);
  await joinGroupByInviteLink(pageB, invite);
  await enterSpace(pageB, 'Bo');
  await expectPeerCount(pageA, 2, NETWORK_TIMEOUT);
  await pageB
    .locator('party-overview joinable-game-card')
    .getByRole('button', { name: 'Install' })
    .click({ timeout: NETWORK_TIMEOUT });
  return [a, b];
}
