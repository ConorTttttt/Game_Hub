import type { Page } from '@playwright/test';
import { test, expect } from '../fixtures/moss';
import { goOnline } from '../helpers/lobby';
import { NETWORK_TIMEOUT, withPartyOfTwo } from '../helpers/party';

/**
 * Slow #16 — Blocking, the word filter and reports.
 *
 * why: a block has to stop signals that arrive from another running Moss, in
 * the lobby and in parties, and has to look like being offline from there.
 */
const messages = (page: Page) => page.locator('foyer-stream .msg-content');

async function say(page: Page, text: string) {
  const input = page.locator('#msg-input textarea').first();
  await input.click();
  await input.pressSequentially(text);
  await page.keyboard.press('Enter');
}

const openParty = (page: Page) =>
  page.locator('groups-sidebar group-sidebar-button').first().click();

const goHome = (page: Page) => page.locator('main-dashboard .home-button').click();

test('a player filters words, reports and blocks another one, and unblocks them', async ({
  bootstrapSrv,
}, testInfo) => {
  test.setTimeout(580_000);
  await withPartyOfTwo({ bootstrap: bootstrapSrv, testInfo }, async ({ A, B, shot }) => {
    const dialog = A.locator('safety-dialog');
    const settings = A.locator('moss-safety-settings');

    await test.step('the word filter is off until it is turned on', async () => {
      await openParty(A);
      await openParty(B);
      await say(B, 'darn, you win');
      await expect(messages(A)).toContainText(['darn, you win'], { timeout: NETWORK_TIMEOUT });
      await A.locator('.rail-avatar').click();
      await A.getByRole('button', { name: 'Safety', exact: true }).click();
      await settings.locator('sl-switch', { hasText: 'Word filter' }).click();
      await settings.getByLabel('Words to cover').fill('darn*');
      await settings.getByRole('button', { name: 'Save' }).click();
      await shot(A, '1-word-filter');
      await A.keyboard.press('Escape');
      await expect(messages(A)).toContainText(['••••, you win']);
      await expect(messages(B)).toContainText(['darn, you win']);
      await shot(A, '2-filtered-chat');
    });

    await test.step('a block in a party stops messages, and looks like being offline', async () => {
      await A.locator('group-peers-status .profile', { hasText: 'Freya' }).click();
      await A.getByRole('button', { name: 'Block or report' }).click();
      await dialog.getByText('Write a report').click();
      await dialog.getByRole('button', { name: 'Harassment or hate' }).click();
      await dialog.getByLabel('What happened?').fill('Kept insulting us');
      await A.waitForTimeout(500);
      await shot(A, '3-block-and-report');
      await dialog.getByRole('button', { name: 'Block and save report' }).click();
      await expect(messages(A)).toHaveCount(0);
      await expect(A.locator('group-peers-status')).toContainText('Blocked (1)');
      await expect(B.locator('group-peers-status')).toContainText('Offline', { timeout: 90_000 });
      await say(B, 'can you read this');
      await expect(messages(B)).toHaveCount(2);
      await A.waitForTimeout(5_000);
      await expect(messages(A)).toHaveCount(0);
      await shot(A, '4-blocked-in-party');
    });

    await test.step('the report and the block are in the settings', async () => {
      await A.locator('.rail-avatar').click();
      const report = settings.locator('.report');
      await expect(report).toContainText('Freya · Harassment or hate');
      await expect(report).toContainText('Kept insulting us');
      await report.getByText('What they wrote').click();
      await expect(report).toContainText('darn, you win');
      await A.waitForTimeout(500);
      await shot(A, '5-settings');
      await settings.getByRole('button', { name: 'Unblock Freya' }).click();
      await expect(settings.getByText('You have not blocked anybody.')).toBeVisible();
      await A.keyboard.press('Escape');
      await expect(messages(A)).toHaveCount(1);
      await expect(A.locator('group-peers-status .profile', { hasText: 'Freya' })).toBeVisible();
      await expect(async () => {
        await say(B, 'hello again');
        await expect(messages(A).last()).toContainText('hello again', { timeout: 10_000 });
      }).toPass({ timeout: NETWORK_TIMEOUT });
    });

    await test.step('a block in the lobby hides both from each other', async () => {
      await goHome(A);
      await goHome(B);
      const [lobbyA, lobbyB] = [await goOnline(A, 'Rowan'), await goOnline(B, 'Freya')];
      const freya = lobbyA.locator('.player', { hasText: 'Freya' });
      const rowan = lobbyB.locator('.player', { hasText: 'Rowan' });
      await expect(freya).toBeVisible({ timeout: NETWORK_TIMEOUT });
      await expect(rowan).toBeVisible({ timeout: NETWORK_TIMEOUT });
      await lobbyB.getByLabel('Your status').fill('darning socks');
      await lobbyB.getByRole('button', { name: 'Save' }).click();
      await expect(freya).toContainText('••••••• socks', { timeout: 60_000 });
      await freya.getByRole('button', { name: 'Block or report Freya' }).click();
      await A.waitForTimeout(500);
      await shot(A, '6-block-in-lobby');
      await dialog.getByRole('button', { name: 'Block', exact: true }).click();
      await expect(freya).toHaveCount(0);
      await expect(rowan).toHaveCount(0, { timeout: 60_000 });
      // Longer than the time between two reports, which must not show either again.
      await A.waitForTimeout(25_000);
      await expect(freya).toHaveCount(0);
      await expect(rowan).toHaveCount(0);
      await lobbyA.getByRole('button', { name: 'Blocked (1)' }).click();
      await settings.getByRole('button', { name: 'Unblock Freya' }).click();
      await A.keyboard.press('Escape');
      await expect(freya).toBeVisible({ timeout: 60_000 });
      await expect(rowan).toBeVisible({ timeout: 60_000 });
    });
  });
});
