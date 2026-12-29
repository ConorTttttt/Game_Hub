import { expect, type Page } from '@playwright/test';

/** Opens the lobby and goes in under a name. */
export async function goOnline(page: Page, nickname: string) {
  await page.locator('tool-library').getByRole('button', { name: 'Find players' }).click();
  const lobby = page.locator('find-players');
  await lobby.getByLabel('Nickname').fill(nickname);
  await lobby.getByRole('button', { name: 'Go online' }).click();
  await expect(lobby.getByText(`Others see you as ${nickname}`)).toBeVisible({ timeout: 90_000 });
  return lobby;
}

/** Opens the page with my friends. */
export async function openFriends(page: Page) {
  await page
    .locator('tool-library')
    .getByRole('button', { name: /^Friends/ })
    .click();
  return page.locator('friends-list');
}
