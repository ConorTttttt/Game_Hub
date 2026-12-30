import type { Page } from '@playwright/test';
import { openToolLibrary } from './tools';

/** Opens the page with my match history, ratings and achievements. */
export async function openMatches(page: Page) {
  await openToolLibrary(page);
  await page.locator('tool-library').getByRole('button', { name: 'Matches' }).click();
  return page.locator('match-history');
}
