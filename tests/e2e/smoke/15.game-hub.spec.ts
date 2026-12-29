import { test, expect, launchMoss, closeMoss } from '../fixtures/moss';
import { startFreshIfLegacyImport, waitForBoot } from '../helpers/bootToReady';
import { createGroupFromMainDashboard, enterSpace } from '../helpers/groups';
import { goHome } from '../helpers/settings';
import { submitInstallDialog } from '../helpers/tools';
import { FIXTURE_TOOL_INSTALL_OPTIONS, FIXTURE_TOOL_TITLE } from '../fixtures/toolCuration';

/**
 * Smoke #15 — from the Game Store to a running game.
 *
 * why: this is the main path of the hub. The same button installs a game that
 * no party has and launches one that a party has, and the party page launches
 * it too. Each of these goes through another event of the dashboard.
 */
test('a game is installed and launched from the store and from the party', async ({
  toolCurationServer,
  bootstrapSrv,
}) => {
  test.setTimeout(360_000);
  const moss = await launchMoss({
    profileName: `pw-game-hub-${Date.now()}`,
    toolCurationUrl: toolCurationServer.curationUrl,
    bootstrap: bootstrapSrv,
  });
  const page = moss.mainWindow;
  const card = page.locator('installable-tools article', { hasText: FIXTURE_TOOL_TITLE });
  const openGame = page.locator('group-area-sidebar applet-sidebar-button .selected');
  const openOverview = page.locator('group-area-sidebar .home');

  try {
    await waitForBoot(page, 90_000);
    await startFreshIfLegacyImport(page);
    await createGroupFromMainDashboard(page, { name: 'Hub Party' });
    await enterSpace(page, 'player-one');
    await expect(page.locator('party-overview')).toContainText('No games yet');

    await goHome(page);
    await card.getByRole('button', { name: 'Install' }).click();
    await card.locator('sl-menu-item', { hasText: 'Hub Party' }).click();
    await submitInstallDialog(page, FIXTURE_TOOL_INSTALL_OPTIONS);
    await expect(openGame).toHaveCount(1, { timeout: 60_000 });

    await openOverview.click();
    await expect(openGame).toHaveCount(0);
    await page.locator('party-overview').getByRole('button', { name: 'Launch' }).click();
    await expect(openGame).toHaveCount(1);

    await goHome(page);
    await page.getByRole('button', { name: /^Installed Library/ }).click();
    await card.getByRole('button', { name: 'Launch' }).click();
    await expect(openGame).toHaveCount(1);
    await expect(page.locator('tool-library')).toBeHidden();
  } finally {
    await closeMoss(moss);
  }
});
