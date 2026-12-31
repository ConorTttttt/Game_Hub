import type { Page } from '@playwright/test';
import { test, expect, launchMoss, closeMoss, LaunchedMoss } from '../fixtures/moss';
import { waitForState } from '../helpers/bootToReady';
import { serveGames } from '../helpers/games';

const NETWORK_TIMEOUT = 180_000;

test('two strangers press Play now and play, without anybody accepting anything', async ({
  bootstrapSrv,
}, testInfo) => {
  test.setTimeout(580_000);
  const games = await serveGames();
  const apps: LaunchedMoss[] = [];
  const launch = async (name: string) => {
    const app = await launchMoss({
      profileName: `pw-playnow-${name}-${Date.now()}`,
      bootstrap: bootstrapSrv,
      toolCurationUrl: games.url,
    });
    apps.push(app);
    await waitForState(app.mainWindow, ['Running']);
    return app.mainWindow;
  };
  const shot = (page: Page, name: string) =>
    page.screenshot({ path: testInfo.outputPath(`${name}.png`) });
  const playNow = async (page: Page, nickname: string) => {
    const card = page.locator('play-now-card');
    await card.getByLabel('Nickname').fill(nickname);
    await card.getByRole('button', { name: 'Play now' }).click();
  };
  const gameOf = (page: Page) => page.frameLocator('iframe[src*="applet"]').first();
  const bar = (page: Page) => page.locator('quick-match-bar');
  const lockIn = (page: Page) =>
    gameOf(page).getByRole('button', { name: 'Lock in board' }).click({ timeout: NETWORK_TIMEOUT });

  try {
    const [A, B] = await Promise.all([launch('rowan'), launch('freya')]);
    await shot(A, '1-first-screen');

    await test.step('whoever waits can practise in the meantime', async () => {
      await playNow(A, 'Rowan');
      const waiting = A.locator('play-now-waiting');
      await expect(waiting).toContainText('Looking for an opponent for Salvo', { timeout: 90_000 });
      const practice = waiting.frameLocator('iframe');
      await practice.getByRole('button', { name: 'Lock in board' }).click({ timeout: 30_000 });
      await expect(practice.getByTestId('target-board')).toBeVisible();
      await shot(A, '2-waiting');
    });

    await test.step('the match starts by itself for both', async () => {
      const pressed = Date.now();
      await playNow(B, 'Freya');
      await expect(A.locator('play-now-waiting')).toContainText('Found Freya', {
        timeout: NETWORK_TIMEOUT,
      });
      const found = Date.now();
      await shot(A, '3-found');
      await expect(bar(A)).toContainText('Playing with Freya', { timeout: NETWORK_TIMEOUT });
      await expect(bar(B)).toContainText('Playing with Rowan', { timeout: NETWORK_TIMEOUT });
      const joined = Date.now();
      await Promise.all([lockIn(A), lockIn(B)]);
      const started = Date.now();
      const seconds = (from: number, to: number) => `${Math.round((to - from) / 1000)} s`;
      testInfo.annotations.push({
        type: 'timing',
        description: `found ${seconds(pressed, found)}, party ${seconds(found, joined)}, game ${seconds(joined, started)}`,
      });
      // eslint-disable-next-line no-console
      console.log(testInfo.annotations.at(-1)!.description);
      for (const page of [A, B]) {
        await expect(gameOf(page).getByTestId('target-board')).toBeVisible({
          timeout: NETWORK_TIMEOUT,
        });
      }
      await shot(A, '4-match');
    });

    await test.step('after the match both can agree to a rematch', async () => {
      const game = gameOf(B);
      await game.getByTestId('resign').click();
      await game
        .locator('dialog')
        .getByRole('button', { name: /resign/i })
        .click();
      await expect(bar(A)).toContainText('The match with Freya is over', {
        timeout: NETWORK_TIMEOUT,
      });
      await shot(A, '5-over');
      await expect(gameOf(A).getByTestId('verify-badge')).toHaveAttribute(
        'data-status',
        'verified',
        { timeout: NETWORK_TIMEOUT },
      );
      await bar(A).getByRole('button', { name: 'Rematch' }).click();
      await expect(bar(B)).toContainText('Rowan wants a rematch', { timeout: 60_000 });
      await shot(B, '6-rematch');
      await bar(B).getByRole('button', { name: 'Accept rematch' }).click();
      await Promise.all([lockIn(A), lockIn(B)]);
      await expect(gameOf(A).getByTestId('target-board')).toBeVisible({ timeout: NETWORK_TIMEOUT });
    });

    await test.step('they become friends, and leaving takes the party away', async () => {
      await bar(A).getByRole('button', { name: 'Add Freya as a friend' }).click();
      const request = B.locator('lobby-requests .request', { hasText: 'wants to be friends' });
      await request.getByRole('button', { name: 'Accept' }).click({ timeout: 60_000 });
      await expect(bar(A).getByText('Friend', { exact: true })).toBeVisible({ timeout: 60_000 });
      // The match is running, so leaving asks first.
      await bar(B).getByRole('button', { name: 'Leave' }).click();
      await shot(B, '7-leaving');
      await bar(B).getByRole('button', { name: 'Leave anyway' }).click();
      await expect(B.locator('play-now-card')).toBeVisible();
      await expect(bar(A)).toContainText('Freya left', { timeout: 60_000 });
      await bar(A).getByRole('button', { name: 'Leave' }).click();
      await expect(A.locator('play-now-card')).toBeVisible();
      await shot(A, '8-back');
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
