import { test, expect } from '../fixtures/moss';
import { openMatches } from '../helpers/matches';
import { NETWORK_TIMEOUT, withPartyOfTwo } from '../helpers/party';

// why: these games come from other makers. Each test checks what the store promises:
// both members of a party can install the game, and what one does reaches the other.

test('two party members play Ping2Pong to the end', async ({ bootstrapSrv }, testInfo) => {
  test.setTimeout(580_000);
  const options = { bootstrap: bootstrapSrv, testInfo };
  await withPartyOfTwo(options, async ({ A, B, installForBoth, shot }) => {
    const { gameA, gameB } = await installForBoth('Ping2Pong');
    // The names come from the party, so nobody has to register.
    await expect(gameA.locator('.user-header')).toContainText('Rowan', { timeout: 60_000 });
    await expect(gameB.locator('.user-header')).toContainText('Freya', { timeout: 60_000 });

    const freya = gameA.locator('.online-users li', { hasText: 'Freya' });
    await freya.getByRole('button', { name: 'Invite' }).click({ timeout: NETWORK_TIMEOUT });
    const invitation = gameB.locator('.invitation-popup');
    await expect(invitation).toContainText('Rowan', { timeout: NETWORK_TIMEOUT });
    await shot(B, 'pong-1-invited');
    await invitation.getByRole('button', { name: 'Accept' }).click();

    const canvasA = gameA.locator('canvas');
    const canvasB = gameB.locator('canvas');
    await expect(canvasA).toBeVisible({ timeout: NETWORK_TIMEOUT });
    await expect(canvasB).toBeVisible({ timeout: NETWORK_TIMEOUT });

    await test.step('the paddle that one player moves also moves for the other', async () => {
      const paddle = () =>
        canvasA.evaluate((el: HTMLCanvasElement) => {
          const right = el.getContext('2d')!.getImageData(795, 0, 1, 600).data;
          return Array.from({ length: 600 }, (_, y) => right[y * 4]).findIndex((red) => red < 50);
        });
      await expect(gameB.locator('.players-info')).toContainText('Rowan');
      const box = (await canvasB.boundingBox())!;
      const x = box.x + box.width / 2;
      await B.mouse.move(x, box.y + box.height / 2);
      await B.mouse.down();
      await B.mouse.move(x, box.y + box.height, { steps: 10 });
      await B.mouse.up();
      await expect.poll(paddle).toBeGreaterThan(450);
      await shot(A, 'pong-2-playing-a');
      await shot(B, 'pong-2-playing-b');
    });

    await test.step('the match ends for both and counts in the leaderboard', async () => {
      const backA = gameA.getByRole('button', { name: 'Back to Lobby' });
      const backB = gameB.getByRole('button', { name: 'Back to Lobby' });
      await expect(backA).toBeVisible({ timeout: 240_000 });
      await expect(backB).toBeVisible({ timeout: NETWORK_TIMEOUT });
      await shot(B, 'pong-3-end');
      await backA.click();
      await backB.click();
      await expect(gameB.locator('.dashboard-col-left')).toContainText('10', {
        timeout: NETWORK_TIMEOUT,
      });
      await shot(B, 'pong-4-leaderboard');
    });

    await test.step('the match is confirmed in the history of both', async () => {
      for (const page of [A, B]) {
        const matches = await openMatches(page);
        await expect(matches.locator('.match')).toHaveCount(1, { timeout: NETWORK_TIMEOUT });
        await expect(matches.locator('.rating')).toContainText('Ping2Pong', {
          timeout: NETWORK_TIMEOUT,
        });
      }
    });
  });
});

test('a move in Gamez reaches the other player', async ({ bootstrapSrv }, testInfo) => {
  test.setTimeout(400_000);
  const options = { bootstrap: bootstrapSrv, testInfo };
  await withPartyOfTwo(options, async ({ A, B, installForBoth, shot }) => {
    const { gameA, gameB } = await installForBoth('Gamez');
    const checkers = gameA.locator('div.w-1\\/2', { hasText: 'Checkers' });
    await checkers.getByRole('button').nth(1).click({ timeout: 60_000 });
    await gameA.getByRole('button', { name: 'Confirm' }).click();
    // Both enter the board and take a seat.
    await gameB
      .locator('div.rounded-md.flex.shadow-sm', { hasText: 'Checkers' })
      .getByRole('button')
      .first()
      .click({ timeout: NETWORK_TIMEOUT });
    const pieces = (game: typeof gameA) =>
      game.locator('div.absolute[style*="translate"]:has(> div > svg text)', { hasText: '🔴' });
    await expect(pieces(gameA)).toHaveCount(12, { timeout: 60_000 });
    await expect(pieces(gameB)).toHaveCount(12, { timeout: 60_000 });
    await gameA.getByRole('button', { name: 'Join Game' }).click();
    await gameB.getByRole('button', { name: 'Join Game' }).click();

    const placeForFreya = () => pieces(gameB).first().getAttribute('style');
    const before = await placeForFreya();
    const box = (await pieces(gameA).first().boundingBox())!;
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    await A.mouse.move(x, y);
    await A.mouse.down();
    await A.mouse.move(x + 44, y - 44, { steps: 10 });
    await A.mouse.up();
    await expect.poll(placeForFreya, { timeout: NETWORK_TIMEOUT }).not.toBe(before);
    await shot(A, 'gamez-1-moved-a');
    await shot(B, 'gamez-2-moved-b');
  });
});

test('two party members play the Glass Bead Game', async ({ bootstrapSrv }, testInfo) => {
  test.setTimeout(400_000);
  const options = {
    bootstrap: bootstrapSrv,
    testInfo,
    extraArgs: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  };
  await withPartyOfTwo(options, async ({ A, B, installForBoth, shot }) => {
    const { gameA, gameB } = await installForBoth('Glass Bead Game');
    await gameA.getByRole('button', { name: 'Create game' }).click({ timeout: 60_000 });
    await gameA.getByRole('button', { name: 'Custom' }).click();
    await gameA.getByPlaceholder('Add a custom topic...').fill('Rivers');
    await gameA.getByRole('button', { name: 'Next' }).click();
    await gameA.getByRole('button', { name: 'Next' }).click();
    await gameA.getByRole('button', { name: 'Create game' }).last().click();
    await gameA.getByRole('button', { name: 'Open game: Rivers' }).click({ timeout: 60_000 });
    await expect(async () => {
      await gameB.getByRole('button', { name: 'Refresh' }).click();
      await gameB.getByRole('button', { name: 'Open game: Rivers' }).click({ timeout: 5000 });
    }).toPass({ timeout: NETWORK_TIMEOUT });
    // At this window size the game shows comments, board and videos as three tabs.
    const tab = (game: typeof gameA, index: number) =>
      game.locator('[class*="mobileHeader"] button').nth(index).click();
    await tab(gameA, 0);
    await tab(gameB, 0);
    await gameA.getByPlaceholder('comment...').fill('Hello Freya');
    await gameA.getByRole('button', { name: 'Send' }).click();
    await expect(gameB.getByText('Hello Freya')).toBeVisible({ timeout: NETWORK_TIMEOUT });
    // Players take their turns by speaking, so both have to go live.
    for (const game of [gameA, gameB]) {
      await tab(game, 2);
      await game.getByRole('button', { name: 'Go live' }).click();
      await game.getByRole('button', { name: 'Audio (holochain)' }).click();
      await expect(game.getByRole('button', { name: 'Go offline' })).toBeVisible({
        timeout: 60_000,
      });
    }
    await shot(A, 'beads-1-live');
    await tab(gameA, 1);
    await tab(gameB, 1);
    await gameA.getByRole('button', { name: 'Start game' }).click();
    await gameA.getByRole('button', { name: 'Start game' }).last().click();
    await expect(gameB.getByText('Turn 1 / 3')).toBeVisible({ timeout: NETWORK_TIMEOUT });
    await expect(gameA.getByText('Turn 1 / 3')).toBeVisible();
    await shot(A, 'beads-2-playing-a');
    await shot(B, 'beads-2-playing-b');
  });
});
