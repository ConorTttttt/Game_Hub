import type { FrameLocator } from '@playwright/test';

import { test, expect } from '../fixtures/moss';
import { NETWORK_TIMEOUT, withPartyOfTwo } from '../helpers/party';

const timeout = NETWORK_TIMEOUT;

/** Picks a game in the lobby, and then what to do there. */
const choose = async (game: FrameLocator, name: string, what: RegExp) => {
  await game.locator('.tile', { hasText: name }).click({ timeout });
  await game.locator('dialog').getByRole('button', { name: what }).click();
};

test('two party members play Blackjack and Texas Hold’em', async ({ bootstrapSrv }, testInfo) => {
  test.setTimeout(580_000);
  await withPartyOfTwo(
    { bootstrap: bootstrapSrv, testInfo },
    async ({ A, B, installForBoth, shot }) => {
      const { gameA, gameB } = await installForBoth('Card Games');

      await test.step('Rowan practises alone, and Freya sees no table', async () => {
        await choose(gameA, 'Blackjack', /^Practice alone/);
        await gameA.getByRole('button', { name: 'Place bet' }).click({ timeout });
        const stand = gameA.getByRole('button', { name: 'Stand' });
        const next = gameA.getByRole('button', { name: 'Next round' });
        await expect(stand.or(next)).toBeVisible();
        if (await stand.isVisible()) await stand.click();
        await expect(next).toBeVisible();
        await shot(A, 'cards-0-practice');
        await expect(gameB.locator('.tile', { hasText: 'Blackjack' })).not.toContainText(
          'is dealing',
        );
        await gameA.getByRole('button', { name: 'Leave table' }).click();
      });

      await test.step('Freya sees that Rowan deals, and takes a seat', async () => {
        await choose(gameA, 'Blackjack', /^Deal for the party/);
        await expect(gameB.locator('.tile', { hasText: 'Blackjack' })).toContainText(
          'Rowan is dealing',
          { timeout },
        );
        await shot(B, 'cards-1-lobby');
        await choose(gameB, 'Blackjack', /^Play/);
        await gameA.getByRole('button', { name: 'Start with 1 player' }).click({ timeout });

        await gameB.getByRole('button', { name: 'Add 25' }).click({ timeout });
        await gameB.getByRole('button', { name: 'Place bet' }).click();
        const stand = gameB.getByRole('button', { name: 'Stand' });
        const next = gameB.getByRole('button', { name: 'Next round' });
        // why: a natural 21 leaves nothing to decide
        await expect(stand.or(next)).toBeVisible({ timeout });
        await shot(B, 'cards-2-blackjack');
        if (await stand.isVisible()) await stand.click();
        await expect(next).toBeVisible({ timeout });
        await shot(B, 'cards-3-blackjack-settled');
        await shot(A, 'cards-4-dealer');
      });

      await test.step('back to the lobby', async () => {
        await gameA.getByRole('button', { name: 'Stop dealing' }).click();
        await gameB.getByRole('button', { name: 'Leave table' }).click();
        await expect(gameB.locator('.tile', { hasText: 'Blackjack' })).not.toContainText(
          'is dealing',
          { timeout },
        );
      });

      await test.step('both meet at Texas Hold’em and see each other by name', async () => {
        await choose(gameA, 'Hold', /^Play/);
        await expect(gameB.locator('.tile', { hasText: 'Hold' })).toContainText(
          'Rowan wants to play',
          { timeout },
        );
        await choose(gameB, 'Hold', /^Play/);
        await expect(gameB.locator('.empty-hero')).toContainText("At Rowan's", { timeout });
        await gameA.getByRole('button', { name: 'Start now' }).click({ timeout });
        await expect(gameA.locator('.others')).toContainText('Freya', { timeout });
        await expect(gameB.locator('.others')).toContainText('Rowan', { timeout });
      });

      await test.step('they call and check until the hand is over', async () => {
        const over = /Next hand in/;
        const pass = (game: FrameLocator) => game.getByRole('button', { name: /^(Call|Check)/ });
        let pictured = false;
        await expect(async () => {
          for (const game of [gameA, gameB]) {
            if (await pass(game).isVisible()) await pass(game).click({ timeout: 2000 });
          }
          if (!pictured && (await gameA.locator('.board .slot').count()) === 2) {
            pictured = true;
            await shot(A, 'cards-5-holdem-a');
            await shot(B, 'cards-6-holdem-b');
          }
          await expect(gameA.locator('.dock')).toContainText(over, { timeout: 500 });
        }).toPass({ timeout: 180_000, intervals: [300] });
        await shot(A, 'cards-7-holdem-end');
        await expect(gameB.locator('.board .slot')).toHaveCount(0);
      });
    },
  );
});
