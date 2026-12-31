import fs from 'node:fs';
import type { FrameLocator, Page } from '@playwright/test';

import { closeMoss, expect, test, type LaunchedMoss } from '../fixtures/moss';
import { startToolCurationServer } from '../fixtures/toolCuration';
import { REALTIME_HELPER } from '../helpers/realtimeGame';
import { NETWORK_TIMEOUT, twoPlayersInGame } from '../helpers/twoPlayers';

/** A Salvo build that marks its secret boards with `data-stream-hide`. */
const SALVO = process.env.LIVESTREAM_SALVO_WEBHAPP;
const WATCH_SECONDS = 10;
const SCROLL_SECONDS = 8;

interface PlayerStats {
  pictures: number;
  delayMs: number;
}

test('a player streams a Salvo match to the party without showing their ships', async ({
  bootstrapSrv,
}, testInfo) => {
  test.skip(!fs.existsSync(REALTIME_HELPER), 'Build services/realtime-helper first');
  test.skip(!SALVO, 'Set LIVESTREAM_SALVO_WEBHAPP to a Salvo build that marks its secrets');
  test.setTimeout(580_000);
  const curation = await startToolCurationServer({ webhappPath: SALVO!, title: 'Salvo' });
  const apps: LaunchedMoss[] = [];
  const shot = (page: Page, name: string) =>
    page.screenshot({ path: testInfo.outputPath(`${name}.png`) });

  try {
    const [{ mainWindow: A }, { mainWindow: B }] = await twoPlayersInGame(
      {
        profile: 'livestream',
        title: 'Salvo',
        bootstrap: bootstrapSrv,
        curationUrl: curation.curationUrl,
      },
      apps,
    );
    for (const [name, page] of [
      ['ada', A],
      ['bo', B],
    ] as const) {
      page.on('console', (m) => {
        if (/livestream|failed/i.test(m.text())) console.log(`[${name}] ${m.text()}`);
      });
    }
    const gameA = A.frameLocator('iframe[src*="applet"]').first();
    const gameB = B.frameLocator('iframe[src*="applet"]').first();
    await startMatch(gameA, gameB);

    await test.step('Ada goes live and Bo watches', async () => {
      await A.getByRole('button', { name: 'Go live: Salvo' }).click();
      await expect(A.locator('live-party')).toContainText('You are live: Salvo');
      const stream = B.locator('live-party .stream');
      await expect(stream).toContainText('Live: Salvo', { timeout: 30_000 });
      await stream.getByRole('button', { name: 'Watch' }).click();
      await expect
        .poll(async () => (await stats(B)).pictures, { timeout: 30_000 })
        .toBeGreaterThan(0);
      await expect(A.locator('live-party .mine profile-detail-moss')).toHaveCount(1);
      await shot(A, '1-ada-live');
      await shot(B, '2-bo-watches');
    });

    await test.step('the video of a moving game keeps up', async () => {
      await addMarkers(gameA);
      const before = await stats(B);
      await B.waitForTimeout(WATCH_SECONDS * 1000);
      const pictures = (await stats(B)).pictures - before.pictures;
      const delays: number[] = [];
      for (let i = 0; i < 9; i++) delays.push(await flipDelay(gameA, B, i % 2 === 0));
      delays.sort((x, y) => x - y);
      console.log(
        JSON.stringify({ picturesPerSecond: pictures / WATCH_SECONDS, delaysMs: delays }),
      );
      expect(pictures / WATCH_SECONDS).toBeGreaterThan(10);
      expect(delays[4]).toBeLessThan(1000);
    });

    await test.step('no picture shows a secret, also while the game scrolls', async () => {
      const watched = watchForSecret(B, SCROLL_SECONDS + 1);
      await scrollAround(gameA);
      const { pictures, leaked } = await watched;
      console.log(JSON.stringify({ pictures, leaked }));
      expect(pictures).toBeGreaterThan(30);
      expect(leaked).toBe(0);
      // Without its mark the same square is found, so the search does work.
      await gameA.locator('#test-secret').evaluate((el) => {
        el.removeAttribute('data-stream-hide');
        el.scrollIntoView({ block: 'center' });
      });
      await B.waitForTimeout(2000);
      expect((await watchForSecret(B, 1)).leaked).toBeGreaterThan(0);
    });

    await test.step('the stream covers her board, and shows the rest', async () => {
      for (const board of ['my-board', 'target-board']) {
        await gameA.getByTestId(board).evaluate((el) => el.scrollIntoView({ block: 'center' }));
        await B.waitForTimeout(2000);
        const colors = await distinctColors(B, await share(gameA, board));
        if (board === 'my-board') expect(colors).toBe(1);
        else expect(colors).toBeGreaterThan(5);
        const png = await B.locator('stream-viewer canvas').evaluate((c) =>
          (c as HTMLCanvasElement).toDataURL('image/png'),
        );
        fs.writeFileSync(
          testInfo.outputPath(`3-stream-${board}.png`),
          Buffer.from(png.split(',')[1], 'base64'),
        );
        await shot(A, `4-ada-${board}`);
        await shot(B, `5-bo-${board}`);
      }
    });

    await test.step('Ada stops, and Bo sees that it is over', async () => {
      await A.getByRole('button', { name: 'Stop livestream', exact: true }).click();
      await expect(B.locator('stream-viewer')).toContainText('The livestream is over.');
      await expect(B.locator('live-party .stream')).toHaveCount(0);
    });
  } catch (e) {
    for (const [i, app] of apps.entries()) await shot(app.mainWindow, `failed-${i}`);
    throw e;
  } finally {
    for (const app of apps) await closeMoss(app);
    await curation.close();
  }
});

async function startMatch(gameA: FrameLocator, gameB: FrameLocator): Promise<void> {
  const bo = gameA.getByTestId('party-list').locator('.friend-card', { hasText: 'Bo' });
  await bo.getByRole('button', { name: 'Invite' }).click({ timeout: NETWORK_TIMEOUT });
  await gameB
    .getByTestId('notices')
    .getByRole('button', { name: 'Join game' })
    .click({ timeout: NETWORK_TIMEOUT });
  await gameA.getByRole('button', { name: 'Lock in board' }).click({ timeout: 60_000 });
  await gameB.getByRole('button', { name: 'Lock in board' }).click({ timeout: 60_000 });
  await expect(gameA.getByTestId('target-board')).toBeVisible({ timeout: NETWORK_TIMEOUT });
}

const stats = (page: Page): Promise<PlayerStats> =>
  page.locator('stream-viewer').evaluate((el) => {
    const { livestreams } = (
      el as unknown as { _mossStore: { livestreams: { player?: { stats: PlayerStats } } } }
    )._mossStore;
    return { pictures: 0, delayMs: 0, ...livestreams.player?.stats };
  });

interface Share {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The upper part of an element's box, above a cover's label, as shares of its game's view. */
const share = (game: FrameLocator, testId: string): Promise<Share> =>
  game.getByTestId(testId).evaluate((el) => {
    const { left, top, width, height } = el.getBoundingClientRect();
    return {
      x: (left + width * 0.1) / innerWidth,
      y: (top + height * 0.1) / innerHeight,
      width: (width * 0.8) / innerWidth,
      height: (height * 0.3) / innerHeight,
    };
  });

/** How many clearly different colours a part of the shown stream has. */
const distinctColors = (page: Page, part: Share): Promise<number> =>
  page.locator('stream-viewer canvas').evaluate((el, { x, y, width, height }) => {
    const canvas = el as HTMLCanvasElement;
    const { data } = canvas
      .getContext('2d')!
      .getImageData(
        Math.round(x * canvas.width),
        Math.round(y * canvas.height),
        Math.round(width * canvas.width),
        Math.round(height * canvas.height),
      );
    const seen = new Set<number>();
    for (let i = 0; i < data.length; i += 4) {
      seen.add(((data[i] >> 4) << 8) | ((data[i + 1] >> 4) << 4) | (data[i + 2] >> 4));
    }
    return seen.size;
  }, part);

/**
 * Puts a square into the game that keeps moving, one whose colour the test
 * changes, and a bright magenta secret that scrolls with the page.
 */
const addMarkers = (game: FrameLocator): Promise<void> =>
  game.getByTestId('my-board').evaluate((board) => {
    const add = (css: string): HTMLElement => {
      const el = document.createElement('div');
      el.style.cssText = `position:fixed;top:0;width:60px;height:40px;z-index:99999;${css}`;
      document.body.append(el);
      return el;
    };
    const mover = add('left:200px;background:orange');
    const move = () => {
      mover.style.transform = `translateX(${(performance.now() / 5) % 300}px)`;
      requestAnimationFrame(move);
    };
    move();
    add('left:0;background:rgb(0,0,255)').id = 'flip-marker';
    const secret = add('background:rgb(255,0,255)');
    secret.id = 'test-secret';
    secret.setAttribute('data-stream-hide', '');
    secret.style.position = 'relative';
    board.parentElement!.append(secret);
  });

/** Milliseconds from a change in Ada's game until Bo's screen has it. Both run on one clock. */
async function flipDelay(game: FrameLocator, viewer: Page, green: boolean): Promise<number> {
  const seen = viewer.locator('stream-viewer canvas').evaluate(
    (el, wantGreen) =>
      new Promise<number>((resolve, reject) => {
        setTimeout(() => reject(new Error('The change never arrived')), 5000);
        const context = (el as HTMLCanvasElement).getContext('2d')!;
        const look = () => {
          const [, g, b] = context.getImageData(20, 20, 1, 1).data;
          if (wantGreen ? g > 150 && b < 100 : b > 150 && g < 100) resolve(Date.now());
          else requestAnimationFrame(look);
        };
        look();
      }),
    green,
  );
  // A failure of the wait below is reported at its await.
  seen.catch(() => undefined);
  await viewer.waitForTimeout(300);
  const changed = await game.locator('#flip-marker').evaluate((el, toGreen) => {
    el.style.background = toGreen ? 'rgb(0,255,0)' : 'rgb(0,0,255)';
    return Date.now();
  }, green);
  return (await seen) - changed;
}

/** Looks for the magenta secret in what Bo sees, below the header with its random avatar. */
const watchForSecret = (
  viewer: Page,
  seconds: number,
): Promise<{ pictures: number; leaked: number }> =>
  viewer.locator('stream-viewer canvas').evaluate(
    async (el, [duration, header]) => {
      const canvas = el as HTMLCanvasElement;
      const context = canvas.getContext('2d')!;
      const end = performance.now() + duration * 1000;
      let [pictures, leaked] = [0, 0];
      while (performance.now() < end) {
        await new Promise(requestAnimationFrame);
        const { data } = context.getImageData(0, header, canvas.width, canvas.height - header);
        let magenta = 0;
        for (let i = 0; i < data.length; i += 4) {
          if (data[i] > 170 && data[i + 1] < 90 && data[i + 2] > 170) magenta++;
        }
        pictures++;
        if (magenta > 4) leaked++;
      }
      return { pictures, leaked };
    },
    [seconds, 60] as const,
  );

const scrollAround = (game: FrameLocator): Promise<void> =>
  game.locator('html').evaluate(async (_, seconds) => {
    const scroller = document.scrollingElement!;
    const end = performance.now() + seconds * 1000;
    while (performance.now() < end) {
      const range = scroller.scrollHeight - innerHeight;
      scroller.scrollTop = (range * (1 + Math.sin(performance.now() / 150))) / 2;
      await new Promise(requestAnimationFrame);
    }
  }, SCROLL_SECONDS);
