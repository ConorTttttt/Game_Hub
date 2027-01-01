import type { Page } from '@playwright/test';
import { test, expect, launchMoss, closeMoss, type LaunchedMoss } from '../fixtures/moss';
import { waitForState } from '../helpers/bootToReady';
import { serveGames } from '../helpers/games';
import { goOnline, openFriends } from '../helpers/lobby';

const NETWORK_TIMEOUT = 180_000;

test('friends found a clan, invite each other to a match, and the leader removes a member', async ({
  bootstrapSrv,
}, testInfo) => {
  test.setTimeout(580_000);
  const games = await serveGames();
  await games.setExtraTool({ id: 'ironhold', title: 'Ironhold' });
  const apps: LaunchedMoss[] = [];
  const launch = async (name: string) => {
    const app = await launchMoss({
      profileName: `pw-clan-${name}-${Date.now()}`,
      bootstrap: bootstrapSrv,
      toolCurationUrl: games.url,
    });
    apps.push(app);
    await waitForState(app.mainWindow, ['Running']);
    return app.mainWindow;
  };
  const shot = (page: Page, name: string) =>
    page.screenshot({ path: testInfo.outputPath(`${name}.png`) });
  const openPage = async (page: Page, title: string) => {
    await page
      .locator('tool-library')
      .getByRole('button', { name: new RegExp(`^${title}`) })
      .click();
  };
  const request = (page: Page, text: string) =>
    page.locator('lobby-requests .request', { hasText: text });

  try {
    const [A, B] = await Promise.all([launch('rowan'), launch('freya')]);
    const [clanA, clanB] = [A, B].map((page) => page.locator('clan-page'));

    await test.step('two players become friends', async () => {
      const [lobbyA] = await Promise.all([goOnline(A, 'Rowan'), goOnline(B, 'Freya')]);
      await lobbyA
        .getByRole('button', { name: 'Add Freya as a friend' })
        .click({ timeout: NETWORK_TIMEOUT });
      await request(B, 'wants to be friends')
        .getByRole('button', { name: 'Accept' })
        .click({ timeout: NETWORK_TIMEOUT });
      const friends = await openFriends(A);
      await expect(friends.locator('.friend.online', { hasText: 'Freya' })).toBeVisible({
        timeout: NETWORK_TIMEOUT,
      });
    });

    await test.step('one creates a clan, and the other joins on an invitation', async () => {
      await openPage(A, 'Clan');
      await shot(A, '1-no-clan');
      await clanA.getByLabel('Name', { exact: true }).fill('Iron Wolves');
      await clanA.getByLabel('Tag (2 to 5 letters or digits)').fill('WOLF');
      await clanA.getByLabel('About (optional)').fill('Evenings and weekends, 2v2 mostly');
      await clanA.getByRole('button', { name: 'Create clan' }).click();
      await expect(clanA.locator('header')).toContainText('Iron Wolves', { timeout: 60_000 });
      await clanA.getByRole('button', { name: 'Invite Freya to the clan' }).click();
      const invite = request(B, 'invites you to the clan [WOLF] Iron Wolves');
      await expect(invite).toBeVisible({ timeout: 60_000 });
      await shot(B, '2-clan-invite');
      await invite.getByRole('button', { name: 'Join' }).click();
      await openPage(B, 'Clan');
      for (const page of [clanA, clanB]) {
        await expect(page.locator('clan-members .member')).toHaveCount(2, {
          timeout: NETWORK_TIMEOUT,
        });
      }
      await expect(clanA.locator('.member', { hasText: 'Freya' })).toContainText('Online');
      await expect(clanB.locator('.member', { hasText: 'Rowan' })).toContainText('Leader');
      await shot(A, '3-leader');
      await shot(B, '4-member');
    });

    await test.step('the members chat, and see what they have not read', async () => {
      const [chatA, chatB] = [clanA, clanB].map((page) => page.locator('clan-chat'));
      const write = async (chat: typeof chatA, text: string) => {
        await chat.getByLabel('Message to the clan').fill(text);
        await chat.getByLabel('Message to the clan').press('Enter');
      };
      await openFriends(B);
      await write(chatA, 'Anyone up for 2v2 tonight?');
      await write(chatA, 'I can host around 8');
      await expect(chatA.locator('.bubble')).toHaveCount(2, { timeout: 60_000 });
      const nav = B.locator('tool-library').getByRole('button', { name: /^Clan/ });
      await expect(nav.locator('.count.unread')).toHaveText('2', { timeout: 60_000 });
      await shot(B, '4a-unread');
      await openPage(B, 'Clan');
      await expect(chatB.locator('.bubble')).toHaveText([
        'Anyone up for 2v2 tonight?',
        'I can host around 8',
      ]);
      await write(chatB, 'Count me **in**');
      await write(chatB, 'Wrong chat, sorry');
      await expect(chatA.locator('.bubble')).toHaveCount(4, { timeout: 60_000 });
      await shot(A, '4b-chat');
      const wrong = chatB.locator('li', { hasText: 'Wrong chat' });
      await wrong.hover();
      await wrong.getByRole('button', { name: 'Delete for everybody' }).click();
      for (const chat of [chatA, chatB]) {
        await expect(chat.locator('.bubble')).toHaveCount(3, { timeout: 60_000 });
      }
      await chatA.locator('li', { hasText: 'Count me' }).hover();
      await shot(A, '4c-deleted');
      await B.setViewportSize({ width: 900, height: 700 });
      await shot(B, '4d-narrow');
      await B.setViewportSize({ width: 1200, height: 773 });
    });

    await test.step('the tag shows outside the clan only when its member wants it', async () => {
      const friends = B.locator('friends-list');
      await openFriends(B);
      await expect(friends.locator('.friend', { hasText: 'Rowan' })).not.toContainText('WOLF');
      await clanA.getByLabel('Show the clan tag to everybody').check();
      await B.locator('tool-library').getByRole('button', { name: 'Find players' }).click();
      await expect(B.locator('find-players .player', { hasText: 'Rowan' })).toContainText(
        '[WOLF] Rowan',
        { timeout: 60_000 },
      );
    });

    await test.step('an invitation leads into a match that is not on the list', async () => {
      const [matchesA, matchesB] = [A, B].map((page) => page.locator('open-matches-page'));
      await openPage(A, 'Open matches');
      await openPage(B, 'Open matches');
      await matchesA.getByRole('button', { name: 'Ironhold' }).click();
      await matchesA.getByRole('button', { name: '2v2' }).click();
      await matchesA.getByLabel('Only friends and clan members whom I invite').check();
      await shot(A, '5-form');
      await matchesA.getByRole('button', { name: 'Open match', exact: true }).click();
      await expect(matchesA.locator('match-room')).toContainText('Only players whom you invite');
      // Longer than the time between two reports of the host.
      await B.waitForTimeout(25_000);
      await expect(matchesB.getByRole('listitem').filter({ hasText: 'Ironhold' })).toHaveCount(0);
      await openFriends(B);
      await matchesA.getByRole('button', { name: /^Invite .*Freya to the match/ }).click();
      const invite = request(B, 'invites you to a match');
      await expect(invite).toContainText('1 of 4 players', { timeout: 60_000 });
      await shot(A, '6-host-invites');
      await shot(B, '7-match-invite');
      await invite.getByRole('button', { name: 'Join' }).click();
      await expect(matchesB.locator('match-room')).toContainText('You have a place', {
        timeout: 60_000,
      });
      await expect(matchesA.locator('match-room li', { hasText: 'Freya' })).toContainText('Ready', {
        timeout: NETWORK_TIMEOUT,
      });
      await shot(B, '8-in-the-match');
      await matchesA.getByRole('button', { name: 'Close match' }).click();
    });

    await test.step('a removed member is out, and the clan goes on without them', async () => {
      await openPage(A, 'Clan');
      await openPage(B, 'Clan');
      await clanA.getByRole('button', { name: 'Remove Freya' }).click();
      const dialog = clanA.locator('clan-members moss-dialog');
      await expect(dialog.getByRole('button', { name: 'Remove', exact: true })).toBeVisible();
      await A.waitForTimeout(500);
      await shot(A, '9-remove');
      await dialog.getByRole('button', { name: 'Remove', exact: true }).click();
      await expect(clanA.locator('clan-members .member')).toHaveCount(1, { timeout: 90_000 });
      await expect(clanA.locator('header')).toContainText('Iron Wolves');
      await expect(clanA.locator('clan-chat .bubble')).toHaveCount(3);
      await shot(A, '9-after');
      await expect(clanB.getByRole('button', { name: 'Create clan' })).toBeVisible({
        timeout: NETWORK_TIMEOUT,
      });
      await shot(B, '10-removed');
    });
  } catch (e) {
    for (const [i, app] of apps.entries()) await shot(app.mainWindow, `failed-${i}`);
    throw e;
  } finally {
    for (const app of apps) await closeMoss(app);
    games.close();
  }
});
