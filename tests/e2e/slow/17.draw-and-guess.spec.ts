import type { FrameLocator } from '@playwright/test';

import { test, expect } from '../fixtures/moss';
import { NETWORK_TIMEOUT, withPartyOfTwo } from '../helpers/party';

/** The share of the paper that has ink on it. */
const inked = (game: FrameLocator) =>
  game.locator('canvas').evaluate((canvas: HTMLCanvasElement) => {
    const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
    let dark = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i]! < 128) dark++;
    return dark / (data.length / 4);
  });

test('two party members play a match of Draw and Guess', async ({ bootstrapSrv }, testInfo) => {
  test.setTimeout(400_000);
  await withPartyOfTwo(
    { bootstrap: bootstrapSrv, testInfo },
    async ({ A, B, installForBoth, shot }) => {
      const { gameA, gameB } = await installForBoth('Draw and Guess');

      await test.step('players see each other under their names in the party', async () => {
        const timeout = NETWORK_TIMEOUT;
        await expect(gameA.locator('.players')).toContainText('Freya', { timeout });
        await expect(gameA.locator('.players')).toContainText('Rowan (you)');
        await expect(gameB.locator('.players')).toContainText('Rowan', { timeout });
        await shot(A, 'draw-1-lobby');
      });

      await gameA.getByRole('button', { name: '1', exact: true }).click();
      await gameA.getByRole('button', { name: 'Start' }).click();
      const word = await gameA.locator('.choices button').first().innerText();
      await gameA.locator('.choices button').first().click();

      await test.step('the guesser sees the drawing, but not the word', async () => {
        const box = (await gameA.locator('canvas').boundingBox())!;
        const at = (turn: number): [number, number] => [
          box.x + box.width * (0.5 + 0.25 * Math.cos(turn)),
          box.y + box.height * (0.5 + 0.35 * Math.sin(turn)),
        ];
        await A.mouse.move(...at(0));
        await A.mouse.down();
        for (let step = 1; step <= 60; step++) await A.mouse.move(...at((step * Math.PI) / 30));
        await A.mouse.up();
        await expect.poll(() => inked(gameA)).toBeGreaterThan(0.01);
        const drawn = await inked(gameA);
        // why: the two papers may differ in size, so only the share of ink can be compared
        await expect.poll(async () => Math.abs((await inked(gameB)) - drawn)).toBeLessThan(0.003);
        await expect(gameB.getByTestId('word')).toContainText('letters');
        await expect(gameB.locator('body')).not.toContainText(word);
      });

      const guess = async (game: FrameLocator, text: string) => {
        await game.getByLabel('Your guess', { exact: true }).fill(text);
        await game.getByRole('button', { name: 'Send guess' }).click();
      };
      await test.step('a wrong guess shows for both, and the right one scores', async () => {
        await guess(gameB, 'spaghetti');
        await expect(gameA.getByTestId('feed')).toContainText('spaghetti');
        await shot(A, 'draw-2-drawer');
        await shot(B, 'draw-3-guesser');
        await guess(gameB, word);
        await expect(gameB.getByTestId('sheet')).toContainText(word);
        await expect(gameA.getByTestId('feed')).toContainText('Freya guessed it');
      });

      await test.step('the other player draws, and the match ends', async () => {
        const next = gameB.locator('.choices button').first();
        const nextWord = await next.innerText({ timeout: 15_000 });
        await next.click();
        await guess(gameA, nextWord);
        for (const game of [gameA, gameB])
          await expect(game.getByRole('button', { name: 'Play again' })).toBeVisible({
            timeout: 15_000,
          });
        await shot(B, 'draw-4-end');
      });
    },
  );
});
