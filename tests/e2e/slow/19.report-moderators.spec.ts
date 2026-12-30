import type { Page } from '@playwright/test';
import { test, expect } from '../fixtures/moss';
import { goOnline } from '../helpers/lobby';
import { NETWORK_TIMEOUT, withPartyOfTwo } from '../helpers/party';

/**
 * Slow #19 — Reports reach a moderator.
 *
 * why: a report travels between two running apps, which both read online who the
 * moderators are, and it has to survive that the moderator is not there yet.
 */
const settings = (page: Page) => page.locator('safety-reports');

async function openSafetySettings(page: Page) {
  await page.locator('.rail-avatar').click();
  await page.getByRole('button', { name: 'Safety', exact: true }).click();
}

test('a report waits for the moderator, arrives, and is confirmed', async ({
  bootstrapSrv,
}, testInfo) => {
  test.setTimeout(580_000);
  const options = { bootstrap: bootstrapSrv, testInfo };
  await withPartyOfTwo(options, async ({ A, B, shot, setModerators }) => {
    const home = (page: Page) => page.locator('main-dashboard .home-button').click();
    const mine = settings(A).locator('.own .report');

    await test.step('without moderators a report stays with its writer', async () => {
      await A.locator('groups-sidebar group-sidebar-button').first().click();
      await A.locator('group-peers-status .profile', { hasText: 'Freya' }).click();
      await A.getByRole('button', { name: 'Block or report' }).click();
      const dialog = A.locator('safety-dialog');
      await dialog.getByText('Block this player').click();
      await dialog.getByText('Write a report').click();
      await dialog.getByRole('button', { name: 'Cheating' }).click();
      await dialog.getByLabel('What happened?').fill('Moved twice in one turn');
      await expect(dialog).toContainText('Nobody else receives it');
      await dialog.getByRole('button', { name: 'Save report' }).click();
    });

    await test.step('Freya goes online and becomes the moderator', async () => {
      await home(B);
      await goOnline(B, 'Freya');
      await B.evaluate(() => {
        navigator.clipboard.writeText = async (text) => void (document.title = text);
      });
      await openSafetySettings(B);
      await settings(B).getByRole('button', { name: 'Copy key' }).click();
      const key = await B.title();
      expect(key).toMatch(/^uhCAk/);
      setModerators([{ name: 'Freya', key }]);
      await B.keyboard.press('Escape');
      await openSafetySettings(B);
      await expect(settings(B)).toContainText('Reports from players');
    });

    await test.step('Rowan sends the report, which waits until Rowan is online', async () => {
      await openSafetySettings(A);
      await expect(mine).toContainText('Only on this computer');
      await mine.getByRole('button', { name: 'Send to moderators' }).click();
      await expect(mine).toContainText('Waiting.');
      await A.waitForTimeout(500);
      await shot(A, '1-waiting');
      await A.keyboard.press('Escape');
      await home(A);
      await goOnline(A, 'Rowan');
    });

    await test.step('it arrives, and Rowan sees that', async () => {
      const received = settings(B).locator('.inbox .report');
      await expect(received).toContainText('Moved twice in one turn', { timeout: NETWORK_TIMEOUT });
      await expect(received).toContainText('Freya · Cheating');
      await expect(received).toContainText('Reported by Rowan');
      await shot(B, '2-inbox');
      await openSafetySettings(A);
      await expect(mine).toContainText('Received by Freya');
      await shot(A, '3-received');
      await received.getByRole('button', { name: 'Delete' }).click();
      await expect(received).toHaveCount(0);
    });

    await test.step('the dialog names the moderators', async () => {
      await A.keyboard.press('Escape');
      await A.locator('groups-sidebar group-sidebar-button').first().click();
      await A.locator('group-peers-status .profile', { hasText: 'Freya' }).click();
      await A.getByRole('button', { name: 'Block or report' }).click();
      const dialog = A.locator('safety-dialog');
      await dialog.getByText('Write a report').click();
      await dialog.getByRole('button', { name: 'Spam' }).click();
      await expect(dialog).toContainText('Goes to the moderators: Freya');
      await expect(dialog.getByRole('button', { name: 'Block and send report' })).toBeEnabled();
      await A.waitForTimeout(500);
      await shot(A, '4-dialog');
    });
  });
});
