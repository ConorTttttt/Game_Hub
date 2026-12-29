import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect, launchMoss, closeMoss, LaunchedMoss } from '../fixtures/moss';
import { waitForState } from '../helpers/bootToReady';
import {
  createGroupFromMainDashboard,
  enterSpace,
  getCurrentGroupInviteLink,
  joinGroupByInviteLink,
} from '../helpers/groups';
import { expectPeerCount, installToolFromLibrary, openToolInGroup } from '../helpers/tools';

const GAMES_DIR = path.resolve('games');
const GAMES_URL = 'https://raw.githubusercontent.com/ConorTttttt/Game_Hub/main/games';
const NETWORK_TIMEOUT = 120_000;

/** Serves the games folder, with the addresses in the lists pointing to this server. */
async function serveGames() {
  const server = http.createServer((req, res) => {
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const file = path.join(GAMES_DIR, path.normalize(req.url ?? '/'));
    res.setHeader('access-control-allow-origin', '*');
    if (!fs.existsSync(file)) return res.writeHead(404).end();
    const bytes = fs.readFileSync(file);
    res.end(file.endsWith('.json') ? bytes.toString().replaceAll(GAMES_URL, base) : bytes);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}/curations-0.16.json`, close: () => server.close() };
}

test('two party members install Salvo from the store and play', async ({
  bootstrapSrv,
}, testInfo) => {
  test.setTimeout(580_000);
  const games = await serveGames();
  const apps: LaunchedMoss[] = [];
  const launch = async (name: string) => {
    const app = await launchMoss({
      profileName: `pw-salvo-${name}-${Date.now()}`,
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
    await createGroupFromMainDashboard(A, { name: 'Harbour' });
    await enterSpace(A, 'Rowan');
    const invite = await getCurrentGroupInviteLink(A);
    await installToolFromLibrary(A, { toolName: 'Salvo', groupName: 'Harbour' });
    const gameA = await openToolInGroup(A, 'Salvo');
    await expect(gameA.getByTestId('party-list')).toContainText('Nobody else', { timeout: 60_000 });
    await expect(gameA.locator('#guest-key')).toBeHidden();
    await expect(gameA.locator('html')).toHaveAttribute('data-theme', 'dark');

    const B = await launch('freya');
    await joinGroupByInviteLink(B, invite);
    await enterSpace(B, 'Freya');
    await expectPeerCount(A, 2, NETWORK_TIMEOUT);
    await shot(B, '1-joined');
    const gameB = await addSharedGame(B);
    await shot(B, '1-installed');

    await test.step('players see each other by name and one invites the other', async () => {
      const freya = gameA.getByTestId('party-list').locator('.friend-card', { hasText: 'Freya' });
      await expect(freya).toBeVisible({ timeout: NETWORK_TIMEOUT });
      await shot(A, '2-lobby');
      await freya.getByRole('button', { name: 'Invite' }).click();
      const notice = gameB.getByTestId('notices');
      await expect(notice).toContainText('Rowan invited you', { timeout: NETWORK_TIMEOUT });
      await shot(B, '3-invited');
      await notice.getByRole('button', { name: 'Join game' }).click();
    });

    await test.step('both seal a board and exchange shots', async () => {
      await gameA.getByRole('button', { name: 'Lock in board' }).click();
      await gameB.getByRole('button', { name: 'Lock in board' }).click({ timeout: 60_000 });
      const turn = /your turn|fire|select/i;
      await expect(gameA.getByTestId('target-board')).toBeVisible({ timeout: NETWORK_TIMEOUT });
      await expect(gameB.getByTestId('target-board')).toBeVisible({ timeout: NETWORK_TIMEOUT });
      await A.waitForTimeout(8000);
      await shot(A, '4-start-a');
      await shot(B, '4-start-b');
      expect(await gameA.getByTestId('turn-banner').innerText()).toMatch(turn);
      await gameA.getByTestId('target-board').click();
      await expect(gameA.getByTestId('target-meta')).toContainText(/1 (hit|miss)/, {
        timeout: NETWORK_TIMEOUT,
      });
      await gameB.getByTestId('target-board').click();
      await expect(gameB.getByTestId('target-meta')).toContainText(/1 (hit|miss)/, {
        timeout: NETWORK_TIMEOUT,
      });
      await shot(A, '5-played-a');
      await shot(B, '5-played-b');
    });

    await test.step('the secret board survives a reload, and the end reveals both', async () => {
      await A.reload();
      await waitForState(A, ['Running']);
      await A.locator('groups-sidebar group-sidebar-button').first().click();
      const again = await openToolInGroup(A, 'Salvo');
      await again.getByRole('button', { name: 'Resume' }).click({ timeout: 60_000 });
      await again.getByTestId('resign').click();
      await again
        .locator('dialog')
        .getByRole('button', { name: /resign/i })
        .click();
      await expect(gameB.getByTestId('verify-badge')).toHaveAttribute('data-status', 'verified', {
        timeout: NETWORK_TIMEOUT,
      });
      await shot(B, '6-end');
    });
  } catch (e) {
    for (const [i, app] of apps.entries()) await shot(app.mainWindow, `failed-${i}`);
    throw e;
  } finally {
    for (const app of apps) await closeMoss(app);
    games.close();
  }
});

/** Adds the game that another member installed in the party. */
async function addSharedGame(page: Page) {
  await page
    .locator('party-overview joinable-game-card')
    .getByRole('button', { name: 'Install' })
    .click({ timeout: NETWORK_TIMEOUT });
  // The game opens by itself once it is installed.
  const game = page.frameLocator('iframe[src*="applet"]').first();
  await expect(game.getByTestId('party-list')).toBeVisible({ timeout: NETWORK_TIMEOUT });
  return game;
}
