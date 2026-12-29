import type { Page } from '@playwright/test';
import { test, expect, launchMoss, closeMoss, LaunchedMoss } from '../fixtures/moss';
import { waitForState } from '../helpers/bootToReady';
import { serveGames } from '../helpers/games';

const NETWORK_TIMEOUT = 180_000;

/** Opens the lobby and goes in under a name. */
async function goOnline(page: Page, nickname: string) {
  await page.locator('tool-library').getByRole('button', { name: 'Find players' }).click();
  const lobby = page.locator('find-players');
  await lobby.getByLabel('Nickname').fill(nickname);
  await lobby.getByRole('button', { name: 'Go online' }).click();
  await expect(lobby.getByText(`Others see you as ${nickname}`)).toBeVisible({ timeout: 90_000 });
  return lobby;
}

test('two strangers find each other in the lobby and end up in the same game', async ({
  bootstrapSrv,
}, testInfo) => {
  test.setTimeout(580_000);
  const games = await serveGames();
  const apps: LaunchedMoss[] = [];
  const launch = async (name: string) => {
    const app = await launchMoss({
      profileName: `pw-lobby-${name}-${Date.now()}`,
      bootstrap: bootstrapSrv,
      toolCurationUrl: games.url,
    });
    apps.push(app);
    await waitForState(app.mainWindow, ['Running']);
    return app.mainWindow;
  };
  const shot = (page: Page, name: string) =>
    page.screenshot({ path: testInfo.outputPath(`${name}.png`) });

  try {
    const A = await launch('rowan');
    await A.locator('tool-library').getByRole('button', { name: 'Find players' }).click();
    await shot(A, '1-outside');
    const lobbyA = await goOnline(A, 'Rowan');
    const B = await launch('freya');
    const lobbyB = await goOnline(B, 'Freya');

    await test.step('they see each other and what the other would play', async () => {
      const salvoB = lobbyB.locator('[data-game="Salvo"]');
      await salvoB.getByRole('button', { name: 'I would play' }).click();
      await expect(lobbyA.locator('.player', { hasText: 'Freya' })).toContainText('Up for Salvo', {
        timeout: NETWORK_TIMEOUT,
      });
      await expect(lobbyA.locator('[data-game="Salvo"]')).toContainText('1 up for it');
    });

    await test.step('an advert reaches the other player', async () => {
      await lobbyA.getByRole('button', { name: 'Post an advert' }).first().click();
      const dialog = lobbyA.locator('advert-dialog');
      await dialog.getByLabel('Message (optional)').fill('Beginners welcome');
      await shot(A, '2-advert-form');
      await dialog.getByRole('button', { name: 'Post', exact: true }).click();
      const advert = lobbyB.locator('.advert', { hasText: 'Beginners welcome' });
      await expect(advert).toContainText('Rowan', { timeout: NETWORK_TIMEOUT });
      await shot(B, '3-advert');
      await advert.getByRole('button', { name: 'Ask to join' }).click();
    });

    await test.step('accepting brings both into Salvo, in a party of their own', async () => {
      const request = A.locator('lobby-requests .request', { hasText: 'Freya' });
      await expect(request).toBeVisible({ timeout: NETWORK_TIMEOUT });
      await shot(A, '4-request');
      await request.getByRole('button', { name: 'Accept' }).click();
      const gameA = A.frameLocator('iframe[src*="applet"]').first();
      const gameB = B.frameLocator('iframe[src*="applet"]').first();
      await expect(gameA.getByTestId('party-list')).toContainText('Freya', {
        timeout: NETWORK_TIMEOUT,
      });
      await expect(gameB.getByTestId('party-list')).toContainText('Rowan', {
        timeout: NETWORK_TIMEOUT,
      });
      await shot(A, '5-game-a');
      await shot(B, '5-game-b');
    });

    await test.step('the advert is closed, and the lobby shows that they play', async () => {
      await A.locator('main-dashboard .home-button').click();
      await expect(lobbyA.locator('.advert')).toHaveCount(0);
      await expect(lobbyA.locator('.player', { hasText: 'Freya' })).toContainText('In Salvo', {
        timeout: 60_000,
      });
      await shot(A, '6-playing');
      await lobbyA.getByRole('button', { name: 'Go offline' }).click();
      await expect(lobbyA.getByRole('button', { name: 'Go online' })).toBeVisible();
    });
  } catch (e) {
    for (const [i, app] of apps.entries()) await shot(app.mainWindow, `failed-${i}`);
    throw e;
  } finally {
    for (const app of apps) await closeMoss(app);
    games.close();
  }
});
