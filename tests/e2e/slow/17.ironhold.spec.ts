import type { Frame, Page } from '@playwright/test';

import { closeMoss, expect, launchMoss, test, type LaunchedMoss } from '../fixtures/moss';
import { waitForState } from '../helpers/bootToReady';
import { serveGames } from '../helpers/games';
import {
  DRAW_ON_PROCESSOR,
  enter,
  huntOther,
  IRONHOLD,
  IRONHOLD_BUILT,
  lobbyFrame,
  matchFrame,
  scoreOf,
  startPlaying,
} from '../helpers/ironhold';
import { goOnline } from '../helpers/lobby';
import { allowRealtime } from '../helpers/realtimeGame';
import { goHome } from '../helpers/settings';
import { openToolInGroup } from '../helpers/tools';
import { twoPlayersInGame } from '../helpers/twoPlayers';

const NETWORK_TIMEOUT = 120_000;

test.skip(!IRONHOLD_BUILT, 'Set IRONHOLD_WEBHAPP and build services/realtime-helper first');

test('a match from the list is played, signed by both, and shows in their careers', async ({
  bootstrapSrv,
}, testInfo) => {
  test.setTimeout(580_000);
  const games = await serveGames();
  await games.setExtraTool({ id: 'ironhold', ...IRONHOLD });
  const apps: LaunchedMoss[] = [];
  const launch = async (name: string) => {
    const app = await launchMoss({
      profileName: `pw-ironhold-${name}-${Date.now()}`,
      bootstrap: bootstrapSrv,
      toolCurationUrl: games.url,
      extraArgs: DRAW_ON_PROCESSOR,
    });
    apps.push(app);
    await waitForState(app.mainWindow, ['Running']);
    await allowRealtime(app);
    app.mainWindow.on('console', (m) => {
      if (m.text().includes('[Ironhold]')) console.log(`${name}:`, m.text().slice(0, 300));
    });
    return app.mainWindow;
  };
  const shot = (name: string) =>
    Promise.all(
      apps.map((app, i) =>
        app.mainWindow.screenshot({ path: testInfo.outputPath(`${name}-${'ab'[i]}.png`) }),
      ),
    );
  const openPage = (page: Page, title: string) =>
    page
      .locator('tool-library')
      .getByRole('button', { name: new RegExp(`^${title}`) })
      .click();

  try {
    const pages = await Promise.all([launch('rowan'), launch('freya')]);
    const [A, B] = pages;

    await test.step('both start their careers', async () => {
      await Promise.all([goOnline(A, 'Rowan'), goOnline(B, 'Freya')]);
      for (const page of pages) {
        await openPage(page, 'Career');
        await page.getByRole('button', { name: 'Start my career' }).click();
      }
      for (const page of pages) {
        await expect(page.getByRole('heading', { name: 'My career' })).toBeVisible({
          timeout: NETWORK_TIMEOUT,
        });
      }
    });

    await test.step('Freya joins the match that Rowan opened', async () => {
      for (const page of pages) await openPage(page, 'Open matches');
      const [listA, listB] = pages.map((page) => page.locator('open-matches-page'));
      await listA.getByRole('button', { name: IRONHOLD.title }).click();
      await expect(listA.getByRole('button', { name: 'Hold the point' })).toBeVisible();
      await listA.getByRole('button', { name: '1v1' }).click();
      await listA.getByRole('button', { name: 'Open match', exact: true }).click();
      await listB
        .getByRole('button', { name: 'Join the match of Rowan' })
        .click({ timeout: NETWORK_TIMEOUT });
      await expect(A.locator('open-match-bar')).toContainText('1v1 with Freya', {
        timeout: NETWORK_TIMEOUT,
      });
    });

    const players = await test.step('the game connects them, and Rowan starts it', async () => {
      const lobbies = await Promise.all(pages.map(lobbyFrame));
      await expect(lobbies[0].locator('#note')).toContainText('counts for careers', {
        timeout: NETWORK_TIMEOUT,
      });
      await shot('1-lobby');
      await lobbies[0].locator('#go').click();
      const frames = await Promise.all(pages.map(matchFrame));
      await startPlaying(frames);
      return frames;
    });

    const kills = await test.step('Rowan hunts Freya until the clock runs out', async () => {
      const [mine, theirs]: Frame[] = players;
      for (const game of players) await enter(game);
      const end = mine.locator('#endScreen');
      for (const until = Date.now() + 240_000; Date.now() < until; ) {
        if (await end.isVisible()) break;
        // She comes to meet him, and never shoots.
        await Promise.all([huntOther(mine), huntOther(theirs, false)]);
        await A.waitForTimeout(100);
      }
      await expect(end).toBeVisible();
      await shot('3-end');
      return scoreOf(mine);
    });
    expect(kills).toBeGreaterThan(0);

    await test.step('the result counts for both', async () => {
      for (const page of pages) {
        await page.locator('open-match-bar').getByRole('button', { name: 'Leave' }).click();
        await page.locator('open-match-bar').getByRole('button', { name: 'Leave anyway' }).click();
        await openPage(page, 'Career');
      }
      for (const [i, page] of pages.entries()) {
        const match = page.locator('career-matches li');
        await expect(match).toContainText(i === 0 ? 'Won' : 'Lost', { timeout: NETWORK_TIMEOUT });
        await expect(match).toContainText(i === 0 ? `${kills} – 0` : `0 – ${kills}`);
      }
      await expect(A.locator('career-details .guns li').first()).toContainText('M4 Carbine');
      await expect(A.locator('career-details .guns li').first()).toContainText(`${kills} kills`);
      await shot('4-career');
    });
  } catch (e) {
    await shot('failed');
    throw e;
  } finally {
    for (const app of apps) await closeMoss(app);
    games.close();
  }
});

test('a party starts a match of its own, in a mode that nobody wins', async ({
  bootstrapSrv,
}, testInfo) => {
  test.setTimeout(580_000);
  const games = await serveGames();
  await games.setExtraTool({ id: 'ironhold', ...IRONHOLD });
  const apps: LaunchedMoss[] = [];
  const shot = (name: string) =>
    Promise.all(
      apps.map((app, i) =>
        app.mainWindow.screenshot({ path: testInfo.outputPath(`${name}-${'ab'[i]}.png`) }),
      ),
    );
  const openCareer = async (page: Page) => {
    await goHome(page);
    await page.locator('tool-library').getByRole('button', { name: 'Career', exact: true }).click();
  };
  const backToTheGame = async (page: Page) => {
    await page.locator('groups-sidebar group-sidebar-button').first().click();
    await openToolInGroup(page, IRONHOLD.title);
  };

  try {
    const players = await twoPlayersInGame(
      {
        profile: 'survival',
        title: IRONHOLD.title,
        bootstrap: bootstrapSrv,
        curationUrl: games.url,
        extraArgs: DRAW_ON_PROCESSOR,
      },
      apps,
    );
    const pages = players.map((p) => p.mainWindow);
    for (const page of pages) {
      // Installing it opens it, which would take him away from the career page again.
      await lobbyFrame(page);
      await openCareer(page);
      await page.getByRole('button', { name: 'Start my career' }).click();
      await expect(page.getByRole('heading', { name: 'My career' })).toBeVisible({
        timeout: NETWORK_TIMEOUT,
      });
      await backToTheGame(page);
    }

    const frames = await test.step('Ada opens Survival, and Bo joins', async () => {
      const [ada, bo] = await Promise.all(pages.map(lobbyFrame));
      await ada.getByRole('button', { name: 'Survival' }).click({ timeout: NETWORK_TIMEOUT });
      await bo.getByRole('button', { name: 'Join' }).click({ timeout: NETWORK_TIMEOUT });
      await shot('1-party');
      // Up to four can play, so Ada decides when they are enough.
      await ada.getByRole('button', { name: 'Start with 2' }).click({ timeout: 60_000 });
      await expect(ada.locator('#note')).toContainText('counts for careers', {
        timeout: NETWORK_TIMEOUT,
      });
      await ada.locator('#go').click();
      return Promise.all(pages.map(matchFrame));
    });

    await test.step('the soldiers get them both', async () => {
      await startPlaying(frames);
      for (const game of frames) await enter(game);
      // Drawn on the processor, the soldiers take minutes to find somebody who stands still.
      // Nobody can be hurt just after the start, so it may take more than one try.
      await expect(async () => {
        await frames[0].evaluate(
          "localMP.damageRemoteFromAI(400, { foe: 'p2' }); localMP.damageHostFromAI(400)",
        );
        await expect(frames[0].locator('#endScreen')).toBeVisible({ timeout: 2000 });
      }).toPass({ timeout: 90_000 });
      for (const game of frames) {
        await expect(game.locator('#endScreen')).toBeVisible({ timeout: 60_000 });
      }
      await shot('2-end');
    });

    await test.step('both careers show how far they got', async () => {
      for (const page of pages) {
        await openCareer(page);
        const match = page.locator('career-matches li');
        await expect(match).toContainText('Finished', { timeout: NETWORK_TIMEOUT });
        await expect(match).toContainText(/Survival · Wave \d/);
      }
      await shot('3-career');
    });
  } catch (e) {
    await shot('failed');
    throw e;
  } finally {
    for (const app of apps) await closeMoss(app);
    games.close();
  }
});
