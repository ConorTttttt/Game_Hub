import type { FrameLocator, Page, TestInfo } from '@playwright/test';
import {
  expect,
  launchMoss,
  closeMoss,
  type LaunchedMoss,
  type LaunchOptions,
} from '../fixtures/moss';
import { waitForState } from './bootToReady';
import { serveGames } from './games';
import {
  createGroupFromMainDashboard,
  enterSpace,
  getCurrentGroupInviteLink,
  joinGroupByInviteLink,
} from './groups';
import { expectPeerCount, installToolFromLibrary, openToolInGroup } from './tools';

export const NETWORK_TIMEOUT = 120_000;

type Party = {
  /** The windows of Rowan and Freya. */
  A: Page;
  B: Page;
  installForBoth: (title: string) => Promise<{ gameA: FrameLocator; gameB: FrameLocator }>;
  shot: (page: Page, name: string) => Promise<unknown>;
  /** Changes who gets reports. The app reads it again when the safety settings open. */
  setModerators: Awaited<ReturnType<typeof serveGames>>['setModerators'];
};

type PartyOptions = {
  bootstrap: LaunchOptions['bootstrap'];
  testInfo: TestInfo;
  extraArgs?: string[];
  /** The store to offer them. By default it has the games of this repository. */
  openStore?: () => Promise<{ url: string; close: () => unknown }>;
};

/** Runs a test with Rowan and Freya in one party. */
export async function withPartyOfTwo(
  { bootstrap, testInfo, extraArgs = [], openStore = serveGames }: PartyOptions,
  play: (party: Party) => Promise<void>,
) {
  const games = await openStore();
  const apps: LaunchedMoss[] = [];
  const shot = (page: Page, name: string) =>
    page.screenshot({ path: testInfo.outputPath(`${name}.png`) });
  const launch = async (name: string) => {
    const app = await launchMoss({
      profileName: `pw-party-${name}-${Date.now()}`,
      bootstrap,
      toolCurationUrl: games.url,
      extraArgs,
    });
    apps.push(app);
    // A native dialog asks before a game may use the microphone. These players press "Allow".
    await app.app.evaluate(({ dialog }) => {
      dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false });
    });
    await waitForState(app.mainWindow, ['Running']);
    return app.mainWindow;
  };

  try {
    const [A, B] = await Promise.all([launch('rowan'), launch('freya')]);
    await createGroupFromMainDashboard(A, { name: 'Harbour' });
    await enterSpace(A, 'Rowan');
    await joinGroupByInviteLink(B, await getCurrentGroupInviteLink(A));
    await enterSpace(B, 'Freya');
    await expectPeerCount(A, 2, NETWORK_TIMEOUT);

    /** Rowan installs the game from the store, and Freya adds it from the party. */
    const installForBoth = async (title: string) => {
      await installToolFromLibrary(A, { toolName: title, groupName: 'Harbour' });
      const gameA = await openToolInGroup(A, title);
      await B.locator('party-overview joinable-game-card')
        .getByRole('button', { name: 'Install' })
        .click({ timeout: NETWORK_TIMEOUT });
      // The game opens by itself once it is installed.
      const gameB = B.frameLocator('iframe[src*="applet"]').first();
      await expect(gameB.locator('body')).toBeVisible({ timeout: NETWORK_TIMEOUT });
      return { gameA, gameB };
    };
    await play({ A, B, installForBoth, shot, setModerators: games.setModerators });
  } catch (e) {
    for (const [i, app] of apps.entries()) await shot(app.mainWindow, `failed-${i}`);
    throw e;
  } finally {
    for (const app of apps) await closeMoss(app);
    await games.close();
  }
}
