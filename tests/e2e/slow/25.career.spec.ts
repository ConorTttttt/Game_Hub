import type { Page } from '@playwright/test';
import { test, expect, launchMoss, closeMoss, type LaunchedMoss } from '../fixtures/moss';
import { waitForState } from '../helpers/bootToReady';
import { playMatch } from '../helpers/career';
import { serveGames } from '../helpers/games';
import { goOnline } from '../helpers/lobby';

const NETWORK_TIMEOUT = 120_000;

test('friends and clan members compare careers that come from signed results', async ({
  bootstrapSrv,
}, testInfo) => {
  test.setTimeout(480_000);
  const games = await serveGames();
  const apps: LaunchedMoss[] = [];
  const launch = async (name: string) => {
    const app = await launchMoss({
      profileName: `pw-career-${name}-${Date.now()}`,
      bootstrap: bootstrapSrv,
      toolCurationUrl: games.url,
    });
    apps.push(app);
    await waitForState(app.mainWindow, ['Running']);
    return app.mainWindow;
  };
  const shot = (page: Page, name: string) =>
    page.screenshot({ path: testInfo.outputPath(`${name}.png`) });
  const openPage = (page: Page, title: string) =>
    page
      .locator('tool-library')
      .getByRole('button', { name: new RegExp(`^${title}`) })
      .click();
  const request = (page: Page, text: string) =>
    page.locator('lobby-requests .request', { hasText: text });

  try {
    const [A, B] = await Promise.all([launch('rowan'), launch('freya')]);
    const [careerA, careerB] = [A, B].map((page) => page.locator('career-page'));
    const row = (page: typeof careerA, name: string) =>
      page.locator('career-leaderboard tbody tr', { hasText: name });

    await test.step('two friends start their careers', async () => {
      const [lobbyA] = await Promise.all([goOnline(A, 'Rowan'), goOnline(B, 'Freya')]);
      await lobbyA
        .getByRole('button', { name: 'Add Freya as a friend' })
        .click({ timeout: NETWORK_TIMEOUT });
      await request(B, 'wants to be friends')
        .getByRole('button', { name: 'Accept' })
        .click({ timeout: NETWORK_TIMEOUT });
      await openPage(A, 'Career');
      await openPage(B, 'Career');
      await shot(A, '1-intro');
      for (const career of [careerA, careerB]) {
        await career.getByRole('button', { name: 'Start my career' }).click();
      }
      await expect(row(careerA, 'Freya')).toBeVisible({ timeout: NETWORK_TIMEOUT });
      await expect(row(careerB, 'Rowan')).toBeVisible({ timeout: NETWORK_TIMEOUT });
      await shot(A, '2-empty');
    });

    await test.step('matches that both signed count for both', async () => {
      const duel = (kills: [number, number], a: string, b: string) => ({
        mode: 'duel',
        kind: 'versus' as const,
        result: { ending: 'finished' as const, kills, points: kills },
        guns: [[{ gun: a, kills: kills[0] }], [{ gun: b, kills: kills[1] }]],
      });
      // The start of a match has to arrive before the other game can report it, as in real play.
      await playMatch([A, B], duel([10, 6], 'rifle', 'sniper'));
      await playMatch([B, A], duel([7, 10], 'sniper', 'sa8'));
      await playMatch([A, B], duel([8, 10], 'rifle', 'shotgun'));
      await playMatch([A, B], {
        mode: 'coop',
        kind: 'together',
        result: { ending: 'cleared', kills: [14, 11], points: [25, 25] },
        guns: [
          [
            { gun: 'rifle', kills: 9 },
            { gun: 'pistol', kills: 5 },
          ],
          [{ gun: 'ds12', kills: 11 }],
        ],
      });
      await playMatch([A, B], {
        mode: 'survival',
        kind: 'together',
        result: { ending: 'finished', kills: [20, 12], points: [7, 7] },
        guns: [[], []],
      });
      // A newer version of the game can have modes that this Game Hub does not know.
      await playMatch([A, B], {
        mode: 'night_raid',
        kind: 'together',
        result: { ending: 'failed', kills: [0, 1], points: [1, 1] },
        guns: [[], []],
      });
      // Three duels: Rowan won two with 28 kills, and Freya one with 23.
      for (const career of [careerA, careerB]) {
        await expect(row(career, 'Rowan')).toContainText(/1.*3.*2.*28.*67/s, {
          timeout: NETWORK_TIMEOUT,
        });
        await expect(row(career, 'Freya')).toContainText(/2.*3.*1.*23.*33/s);
      }
      await expect(careerA.locator('career-details .guns li').first()).toContainText('M4 Carbine');
      await expect(careerA.locator('career-details .guns li').first()).toContainText('27 kills');
      await expect(careerA.locator('career-matches li')).toHaveCount(6);
      await expect(careerA.locator('career-matches li').last()).toContainText('Against Freya (6)');
      await expect(careerA.locator('career-details')).toContainText('1 played, best wave 7');
      await expect(careerA.locator('career-details')).toContainText('night raid');
      await shot(A, '3-career');
      await careerA.locator('career-leaderboard').scrollIntoViewIfNeeded();
      await shot(A, '4-friends');
      await careerA.getByLabel('Mode').selectOption({ label: 'Survival' });
      await expect(row(careerA, 'Rowan')).toContainText(/1.*1.*7.*20/s);
      await careerA.getByLabel('Mode').selectOption({ label: 'All modes against other players' });
    });

    await test.step('the career of a friend opens from the table', async () => {
      await careerA.getByRole('button', { name: 'Career of Freya' }).click();
      await expect(careerA.getByRole('heading', { name: 'Career of Freya' })).toBeVisible();
      await expect(careerA.locator('career-details .guns li').first()).toContainText(
        'SR-7 Longbow',
      );
      await shot(A, '5-freya');
      await careerA.getByRole('button', { name: 'Back to my career' }).click();
    });

    await test.step('a clan has a table of its own', async () => {
      await openPage(A, 'Clan');
      const clan = A.locator('clan-page');
      await clan.getByLabel('Name', { exact: true }).fill('Iron Wolves');
      await clan.getByLabel('Tag (2 to 5 letters or digits)').fill('WOLF');
      await clan.getByRole('button', { name: 'Create clan' }).click();
      await clan
        .getByRole('button', { name: 'Invite Freya to the clan' })
        .click({ timeout: 60_000 });
      await request(B, 'invites you to the clan')
        .getByRole('button', { name: 'Join' })
        .click({ timeout: 60_000 });
      await expect(clan.locator('clan-members .member')).toHaveCount(2, {
        timeout: NETWORK_TIMEOUT,
      });
      await openPage(A, 'Career');
      await careerA.getByRole('button', { name: 'Iron Wolves' }).click();
      await expect(row(careerA, 'Freya')).toContainText('23', { timeout: 30_000 });
      await careerA.locator('career-leaderboard').scrollIntoViewIfNeeded();
      await shot(A, '6-clan');
    });

    await test.step('somebody who hides their career leaves the table', async () => {
      await careerB.getByLabel('Show my career to friends and clan members').uncheck();
      await expect(row(careerA, 'Freya')).toHaveCount(0, { timeout: 60_000 });
      await expect(careerA).toContainText('Do not show their career: Freya');
    });
  } catch (e) {
    for (const [i, app] of apps.entries()) await shot(app.mainWindow, `failed-${i}`);
    throw e;
  } finally {
    for (const app of apps) await closeMoss(app);
    games.close();
  }
});
