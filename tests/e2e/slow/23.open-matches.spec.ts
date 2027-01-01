import { AdminWebsocket } from '@holochain/client';
import type { Page } from '@playwright/test';
import { test, expect, launchMoss, closeMoss, type LaunchedMoss } from '../fixtures/moss';
import { waitForState } from '../helpers/bootToReady';
import { serveGames } from '../helpers/games';

const NETWORK_TIMEOUT = 180_000;

/** How the conductor of this Game Hub is connected to others: `true` for each direct connection. */
async function directConnections(page: Page): Promise<boolean[]> {
  const port = await page.evaluate(
    async () => (await window.electronAPI.getConductorInfo()).admin_port,
  );
  const admin = await AdminWebsocket.connect({
    url: new URL(`ws://127.0.0.1:${port}`),
    wsClientOptions: { origin: 'moss://admin.main' },
  });
  const { transport_stats } = await admin.dumpNetworkStats();
  await admin.client.close();
  return transport_stats.connections.map((c) => c.is_direct);
}

test('strangers find an open match on the list, join it without a code and play', async ({
  bootstrapSrv,
}, testInfo) => {
  test.setTimeout(580_000);
  const games = await serveGames();
  await games.setExtraTool({ id: 'ironhold', title: 'Ironhold' });
  const apps: LaunchedMoss[] = [];
  const launch = async (name: string) => {
    const app = await launchMoss({
      profileName: `pw-open-${name}-${Date.now()}`,
      bootstrap: bootstrapSrv,
      toolCurationUrl: games.url,
    });
    apps.push(app);
    await waitForState(app.mainWindow, ['Running']);
    return app.mainWindow;
  };
  const shot = (page: Page, name: string) =>
    page.screenshot({ path: testInfo.outputPath(`${name}.png`) });
  const openPage = async (page: Page, nickname: string) => {
    await page
      .locator('tool-library')
      .getByRole('button', { name: /^Open matches/ })
      .click();
    const open = page.locator('open-matches-page');
    await open.getByLabel('Nickname').fill(nickname);
    await open.getByRole('button', { name: 'Go online' }).click();
    await expect(open.getByRole('heading', { name: 'Join a match' })).toBeVisible({
      timeout: 90_000,
    });
    return open;
  };
  const gameOf = (page: Page) => page.frameLocator('iframe[src*="applet"]').first();
  const bar = (page: Page) => page.locator('open-match-bar');

  try {
    const [A, B] = await Promise.all([launch('rowan'), launch('freya')]);
    const [listA, listB] = await Promise.all([openPage(A, 'Rowan'), openPage(B, 'Freya')]);

    await test.step('a match with four places is on the list, and closes again', async () => {
      await listA.getByRole('button', { name: 'Ironhold' }).click();
      await shot(A, '1-open-a-match');
      await listA.getByRole('button', { name: '2v2' }).click();
      await listA.getByRole('button', { name: 'Open match', exact: true }).click();
      const entry = listB.getByRole('listitem').filter({ hasText: 'Ironhold · Rowan' });
      await expect(entry).toContainText('1 of 4 players', { timeout: NETWORK_TIMEOUT });
      await shot(B, '2-list');
      await entry.getByRole('button', { name: 'Join the match of Rowan' }).click();
      const room = listA.locator('match-room');
      await expect(room).toContainText('Freya', { timeout: 60_000 });
      await expect(room.locator('li', { hasText: 'Freya' })).toContainText('Ready', {
        timeout: NETWORK_TIMEOUT,
      });
      await expect(listB.locator('match-room')).toContainText('You have a place');
      await expect(listB.locator('match-room li')).toHaveCount(4);
      await shot(A, '3-host-waits');
      await shot(B, '4-guest-waits');
      await room.getByRole('button', { name: 'Close match' }).click();
      await expect(listB.locator('match-room')).toContainText('This match is no longer open', {
        timeout: 60_000,
      });
      await listB.getByRole('button', { name: 'Back to the list' }).click();
      await expect(entry).toHaveCount(0);
    });

    await test.step('the host lets a player in, and the game starts for both', async () => {
      await listA.getByRole('button', { name: 'Salvo' }).click();
      await listA.getByLabel('I decide who joins').check();
      await listA.getByRole('button', { name: 'Open match', exact: true }).click();
      await listB
        .getByRole('button', { name: 'Ask to join the match of Rowan' })
        .click({ timeout: 60_000 });
      const letIn = listA.getByRole('button', { name: 'Let Freya in' });
      await expect(letIn).toBeVisible({ timeout: 60_000 });
      await shot(A, '5-asks');
      await letIn.click();
      await expect(bar(A)).toContainText('1v1 with Freya', { timeout: NETWORK_TIMEOUT });
      await expect(bar(B)).toContainText('1v1 with Rowan', { timeout: NETWORK_TIMEOUT });
      for (const page of [A, B]) {
        await gameOf(page)
          .getByRole('button', { name: 'Lock in board' })
          .click({ timeout: NETWORK_TIMEOUT });
      }
      for (const page of [A, B]) {
        await expect(gameOf(page).getByTestId('target-board')).toBeVisible({
          timeout: NETWORK_TIMEOUT,
        });
      }
      await shot(A, '6-match');
    });

    await test.step('no player sees the address of another where Game Hub promises it', async () => {
      const { lobbyRunning } = await A.evaluate(() => window.electronAPI.getHideAddress());
      const direct = (await Promise.all([A, B].map(directConnections))).flat();
      // eslint-disable-next-line no-console
      console.log(`address hidden: ${lobbyRunning}, direct connections: ${direct}`);
      expect(direct.length).toBeGreaterThan(0);
      if (lobbyRunning) expect(direct).not.toContain(true);
    });

    await test.step('leaving takes the party away', async () => {
      for (const page of [A, B]) {
        await bar(page).getByRole('button', { name: 'Leave' }).click();
        await bar(page).getByRole('button', { name: 'Leave anyway' }).click();
      }
      await expect(listA.getByRole('button', { name: 'Open match', exact: true })).toBeVisible();
      for (const page of [A, B]) {
        await expect(page.locator('groups-sidebar group-sidebar-button')).toHaveCount(0, {
          timeout: 120_000,
        });
      }
    });
  } catch (e) {
    for (const [i, app] of apps.entries()) await shot(app.mainWindow, `failed-${i}`);
    throw e;
  } finally {
    for (const app of apps) await closeMoss(app);
    games.close();
  }
});
