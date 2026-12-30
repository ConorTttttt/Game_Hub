import fs from 'node:fs';
import path from 'node:path';

import { test, expect } from '../fixtures/moss';
import { startToolCurationServer } from '../fixtures/toolCuration';
import { NETWORK_TIMEOUT, withPartyOfTwo } from '../helpers/party';

const GAME = {
  title: 'Draw Together',
  webhappPath: path.resolve(
    __dirname,
    '../../../games/peerkit/test-game/peerkit-test-game.webhapp',
  ),
};

/** The part of the test game's `window.game` that the test calls. */
interface GameWindow {
  game: {
    linesReceived: number;
    party: { players: string[] };
    measure(player: string, count: number, perSecond: number): Promise<number[]>;
  };
}

test.skip(!fs.existsSync(GAME.webhappPath), 'Run `npm run build:game` in games/peerkit first');

test('two party members draw on one board over Peerkit', async ({ bootstrapSrv }, testInfo) => {
  test.setTimeout(400_000);
  const openStore = async () => {
    const { curationUrl, close } = await startToolCurationServer(GAME);
    return { url: curationUrl, close };
  };
  const options = { bootstrap: bootstrapSrv, testInfo, openStore };
  await withPartyOfTwo(options, async ({ A, B, installForBoth, shot }) => {
    const { gameA, gameB } = await installForBoth(GAME.title);
    await expect(gameA.locator('#players')).toContainText('Freya', { timeout: NETWORK_TIMEOUT });
    await expect(gameB.locator('#players')).toContainText('Rowan', { timeout: NETWORK_TIMEOUT });

    await test.step('a line that one player draws appears for the other', async () => {
      const box = (await gameA.locator('canvas').boundingBox())!;
      const at = (turn: number): [number, number] => [
        box.x + box.width * (0.5 + 0.3 * Math.sin(turn)),
        box.y + box.height * (0.5 + 0.35 * Math.sin(2 * turn)),
      ];
      await A.mouse.move(...at(0));
      await A.mouse.down();
      for (let step = 1; step <= 60; step++) await A.mouse.move(...at((step * Math.PI) / 30));
      await A.mouse.up();
      const lines = () =>
        gameB.locator('body').evaluate(() => (window as unknown as GameWindow).game.linesReceived);
      await expect.poll(lines).toBe(60);
      await shot(A, 'peerkit-1-drawing');
      await shot(B, 'peerkit-2-seeing');
    });

    await test.step('the round trip is short', async () => {
      const trips = await gameA.locator('body').evaluate(() => {
        const { game } = window as unknown as GameWindow;
        return game.measure(game.party.players[0]!, 500, 25);
      });
      trips.sort((a, b) => a - b);
      const summary = { count: trips.length, median: trips[250], p99: trips[494], max: trips[499] };
      console.log('Peerkit round trip in ms', JSON.stringify(summary));
      expect(summary.median).toBeLessThan(50);
    });
  });
});
