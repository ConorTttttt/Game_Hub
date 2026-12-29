import type { Page } from '@playwright/test';
import { test, expect, launchMoss, closeMoss, LaunchedMoss } from '../fixtures/moss';
import { waitForState } from '../helpers/bootToReady';
import { serveGames } from '../helpers/games';
import { goOnline } from '../helpers/lobby';

const NETWORK_TIMEOUT = 180_000;

async function openFriends(page: Page) {
  await page
    .locator('tool-library')
    .getByRole('button', { name: /^Friends/ })
    .click();
  return page.locator('friends-list');
}

test('friends see when the other is online and invite each other to a game', async ({
  bootstrapSrv,
}, testInfo) => {
  test.setTimeout(580_000);
  const games = await serveGames();
  const apps: LaunchedMoss[] = [];
  const launch = async (name: string) => {
    const app = await launchMoss({
      profileName: `pw-friends-${name}-${Date.now()}`,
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
    const [A, B] = await Promise.all([launch('rowan'), launch('freya')]);
    await openFriends(A);
    await shot(A, '1-empty');
    const lobbyA = await goOnline(A, 'Rowan');
    const lobbyB = await goOnline(B, 'Freya');
    await lobbyB
      .locator('[data-game="Salvo"]')
      .getByRole('button', { name: 'I would play' })
      .click();

    await test.step('one asks, and the other accepts', async () => {
      const add = lobbyA.getByRole('button', { name: 'Add Freya as a friend' });
      await expect(add).toBeVisible({ timeout: NETWORK_TIMEOUT });
      await shot(A, '2-online');
      await add.click();
      const request = B.locator('lobby-requests .request', { hasText: 'wants to be friends' });
      await expect(request).toContainText('Rowan', { timeout: NETWORK_TIMEOUT });
      await shot(B, '3-request');
      await request.getByRole('button', { name: 'Accept' }).click();
    });

    const friendsA = await openFriends(A);
    const friendsB = await openFriends(B);
    const freya = friendsA.locator('.friend', { hasText: 'Freya' });

    await test.step('each sees the other come and go', async () => {
      await expect(freya).toContainText('Up for Salvo', { timeout: NETWORK_TIMEOUT });
      await expect(friendsB.locator('.friend.online', { hasText: 'Rowan' })).toBeVisible();
      await B.locator('tool-library').getByRole('button', { name: 'Find players' }).click();
      await lobbyB.getByRole('button', { name: 'Go offline' }).click();
      await expect(freya).toContainText('Offline', { timeout: 60_000 });
      await goOnline(B, 'Freya');
      await expect(freya).toContainText('Up for Salvo', { timeout: NETWORK_TIMEOUT });
      const status = friendsB.locator('my-status');
      await openFriends(B);
      await status.getByLabel('Your status').fill('Back at 8, up for a rematch');
      await status.getByRole('button', { name: 'Save' }).click();
      await expect(freya).toContainText('Back at 8, up for a rematch', { timeout: 60_000 });
      await shot(A, '4-friends');
      await A.locator('tool-library').getByRole('button', { name: 'Find players' }).click();
      await expect(lobbyA.locator('.player', { hasText: 'Freya' })).toContainText('Back at 8');
      await shot(A, '4-lobby');
      await openFriends(A);

      await status.getByRole('button', { name: 'Away' }).click();
      await expect(freya).toContainText('Away', { timeout: 60_000 });
      await shot(A, '4-away');
      await status.getByRole('button', { name: 'Appear offline' }).click();
      await expect(freya).toContainText('Offline', { timeout: 60_000 });
      // Longer than the time between two reports, which must not show Freya again.
      await A.waitForTimeout(25_000);
      await expect(freya).toContainText('Offline');
      await expect(friendsB.locator('.friend.online', { hasText: 'Rowan' })).toBeVisible();
      await shot(B, '4-hidden');
      await status.getByRole('button', { name: 'Online', exact: true }).click();
      await expect(freya).toContainText('Up for Salvo', { timeout: 60_000 });
    });

    await test.step('an invitation brings both into Salvo', async () => {
      await freya.getByRole('button', { name: 'Invite to play' }).click();
      await A.waitForTimeout(500);
      await shot(A, '5-pick-game');
      const cutOff = await friendsA
        .locator('invite-dialog [slot="content"]')
        .evaluate((content) => {
          const { right } = content.getBoundingClientRect();
          const scroller = content.assignedSlot!.closest('.dialog-content')!;
          return right > scroller.getBoundingClientRect().right;
        });
      expect(cutOff).toBe(false);
      await friendsA.locator('invite-dialog').getByRole('button', { name: /Salvo/ }).click();
      const invite = B.locator('lobby-requests .request', { hasText: 'invites you to Salvo' });
      await expect(invite).toBeVisible({ timeout: 60_000 });
      await shot(B, '6-invite');
      await invite.getByRole('button', { name: 'Join' }).click();
      for (const [page, other] of [
        [A, 'Freya'],
        [B, 'Rowan'],
      ] as const) {
        const game = page.frameLocator('iframe[src*="applet"]').first();
        await expect(game.getByTestId('party-list')).toContainText(other, {
          timeout: NETWORK_TIMEOUT,
        });
      }
      await shot(A, '7-game');
    });

    await test.step('a request in the party links the member to the friend', async () => {
      const member = A.locator('group-peers-status .profile', { hasText: 'Freya' });
      await member.click();
      const button = A.locator('party-friend-button');
      await button.getByRole('button', { name: 'Add friend' }).click();
      await expect(button).toHaveText(/^\s*Friend\s*$/, { timeout: 60_000 });
      await shot(A, '8-member');
      await A.keyboard.press('Escape');
    });

    await test.step('removing a friend takes both off the lists', async () => {
      await A.locator('main-dashboard .home-button').click();
      await freya.getByRole('button', { name: 'Remove Freya' }).click();
      await A.waitForTimeout(500);
      await shot(A, '9-remove');
      await friendsA.getByRole('button', { name: 'Remove', exact: true }).click();
      await expect(friendsA.getByText('No friends yet')).toBeVisible();
      await B.locator('main-dashboard .home-button').click();
      await openFriends(B);
      await expect(friendsB.getByText('No friends yet')).toBeVisible({ timeout: 60_000 });
    });
  } catch (e) {
    for (const [i, app] of apps.entries()) await shot(app.mainWindow, `failed-${i}`);
    throw e;
  } finally {
    for (const app of apps) await closeMoss(app);
    games.close();
  }
});
