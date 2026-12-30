import type { FrameLocator, Page } from '@playwright/test';
import { test, expect } from '../fixtures/moss';
import { NETWORK_TIMEOUT, withPartyOfTwo } from '../helpers/party';
import { openMatches } from '../helpers/matches';
import { openToolInGroup } from '../helpers/tools';

/** Rowan and Freya start a match of Salvo, and `loser` gives up. */
async function playSalvo(gameA: FrameLocator, gameB: FrameLocator, loser: FrameLocator) {
  const freya = gameA.getByTestId('party-list').locator('.friend-card', { hasText: 'Freya' });
  await freya.getByRole('button', { name: 'Invite' }).click({ timeout: NETWORK_TIMEOUT });
  await gameB
    .getByTestId('notices')
    .getByRole('button', { name: 'Join game' })
    .click({ timeout: NETWORK_TIMEOUT });
  for (const game of [gameA, gameB]) {
    await game.getByRole('button', { name: 'Lock in board' }).click({ timeout: 60_000 });
  }
  for (const game of [gameA, gameB]) {
    await expect(game.getByTestId('target-board')).toBeVisible({ timeout: NETWORK_TIMEOUT });
  }
  await loser.getByTestId('resign').click();
  await loser
    .locator('dialog')
    .getByRole('button', { name: /resign/i })
    .click();
}

test('a match enters the history of both players and survives a reload', async ({
  bootstrapSrv,
}, testInfo) => {
  test.setTimeout(580_000);
  const options = { bootstrap: bootstrapSrv, testInfo };
  await withPartyOfTwo(options, async ({ A, B, installForBoth, shot }) => {
    const { gameA, gameB } = await installForBoth('Salvo');
    await playSalvo(gameA, gameB, gameB);

    const expectMatch = async (page: Page, outcome: string, opponent: string, rating: string) => {
      const matches = await openMatches(page);
      const match = matches.locator('.match');
      await expect(match).toHaveCount(1, { timeout: NETWORK_TIMEOUT });
      await expect(match).toContainText(outcome);
      await expect(match).toContainText(`Against ${opponent}`);
      await expect(matches.locator('.rating')).toContainText(rating, { timeout: NETWORK_TIMEOUT });
    };
    await expectMatch(A, 'Won', 'Freya', '1020');
    await expectMatch(B, 'Lost', 'Rowan', '980');
    await expect(A.locator('achievement-list .unlocked')).toHaveCount(2);
    await expect(B.locator('achievement-list .unlocked')).toHaveCount(1);
    await shot(A, 'matches-a');
    await shot(B, 'matches-b');

    // The game reports the match again after a reload, and it must not count twice.
    await A.reload();
    await A.locator('groups-sidebar group-sidebar-button').first().click({ timeout: 60_000 });
    await openToolInGroup(A, 'Salvo');
    await A.waitForTimeout(8000);
    await expectMatch(A, 'Won', 'Freya', '1020');
  });
});
