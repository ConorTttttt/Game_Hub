import fs from 'node:fs';
import type { Frame } from '@playwright/test';

import { closeMoss, expect, test, type LaunchedMoss } from '../fixtures/moss';
import { startToolCurationServer } from '../fixtures/toolCuration';
import {
  aimAtOther,
  IRONHOLD,
  IRONHOLD_BUILT,
  lobbyFrame,
  matchFrame,
  remotePlayer,
  scoreOf,
  stats,
  type MatchStats,
} from '../helpers/ironhold';
import { goHome } from '../helpers/settings';
import { NETWORK_TIMEOUT, twoPlayersInGame } from '../helpers/twoPlayers';

const SAMPLE_SECONDS = 10;
const SMALL_PICTURE = { width: '360px', height: '260px', top: '60px' };

test.skip(!IRONHOLD_BUILT, 'Set IRONHOLD_WEBHAPP and build services/realtime-helper first');

test('two players play a match of Operation Ironhold over MoQ', async ({
  bootstrapSrv,
}, testInfo) => {
  test.setTimeout(560_000);
  const store = await startToolCurationServer(IRONHOLD);
  const apps: LaunchedMoss[] = [];
  let players: LaunchedMoss[] = [];
  const report: Record<string, unknown> = {};
  const shot = async (name: string): Promise<void> => {
    for (const [i, moss] of (players.length ? players : apps).entries()) {
      await moss.mainWindow.screenshot({ path: testInfo.outputPath(`${name}-${'ab'[i]}.png`) });
    }
  };
  const focus = (moss: LaunchedMoss): Promise<void> =>
    moss.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].focus());

  try {
    const [A, B] = await twoPlayersInGame(
      {
        profile: 'ironhold',
        title: IRONHOLD.title,
        bootstrap: bootstrapSrv,
        curationUrl: store.curationUrl,
        // Draws 3D on the processor, for a machine without a graphics card.
        extraArgs: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
      },
      apps,
    );
    players = [A, B];
    const [pageA, pageB] = [A.mainWindow, B.mainWindow];
    for (const [i, page] of [pageA, pageB].entries()) {
      page.on('console', (m) => {
        if (m.type() === 'error') console.log(`${'ab'[i]}:`, m.text().slice(0, 300));
      });
    }

    await test.step('Ada challenges Bo, and Bo joins', async () => {
      const [lobbyA, lobbyB] = [await lobbyFrame(pageA), await lobbyFrame(pageB)];
      await lobbyA
        .locator('li', { hasText: 'Bo' })
        .getByRole('button', { name: 'CHALLENGE' })
        .click({ timeout: NETWORK_TIMEOUT });
      const join = lobbyB
        .locator('li', { hasText: 'Ada wants to play' })
        .getByRole('button', { name: 'JOIN' });
      // A hub that has not yet heard what the new peer stores cannot send it anything,
      // so the first note may wait for a round of gossip.
      const sent = Date.now();
      await expect(join).toBeVisible({ timeout: 300_000 });
      report.challengeArrivedAfterMs = Date.now() - sent;
      await shot('lobby');
      await join.click();
    });
    const games: [Frame, Frame] = [await matchFrame(pageA), await matchFrame(pageB)];
    const both = (): Promise<MatchStats[]> =>
      Promise.all(games.map(async (g) => (await stats(g))!));

    await test.step('both get ready and the match starts', async () => {
      for (const game of games) {
        // The lightest graphics: without a graphics card, the others draw too few frames.
        await game.locator('#startScreen [data-visual="competitive"]').click();
        await game.locator('#startScreen .cta').click();
        await game.locator('#mpReady').click();
      }
      await expect
        .poll(async () => (await both()).map((s) => s.state), { timeout: 60_000 })
        .toEqual(['playing', 'playing']);
      const [a, b] = await both();
      expect([a.role, b.role].sort()).toEqual(['client', 'host']);
      expect([a.transport, b.transport]).toEqual(['moq-hub', 'moq-hub']);
      expect((a.role === 'host' ? a : b).matchLoop).toBe('worker');
    });

    await shot('match');
    // Drawn on the processor, a full picture takes half a second; the game needs 12 a second.
    for (const game of games) {
      await game.parentFrame()!.evaluate((size) => {
        Object.assign(document.querySelector('iframe')!.style, size);
      }, SMALL_PICTURE);
    }

    // Only one of the two windows can have the mouse, so the players take turns.
    for (const [me, moss] of players.entries()) {
      await test.step(`${me ? 'Bo' : 'Ada'} walks and shoots the other player`, async () => {
        const [mine, theirs] = [games[me], games[1 - me]];
        await focus(moss);
        // A refused mouse lock pauses the game, and a click asks for it again.
        await expect(async () => {
          const enter = mine.locator('#mpReady');
          await ((await enter.isVisible()) ? enter : mine.locator('#pause')).click({
            timeout: 3000,
          });
          await mine.waitForFunction(() => document.pointerLockElement !== null, null, {
            timeout: 3000,
          });
        }).toPass({ timeout: 40_000 });
        const before = await remotePlayer(theirs);
        const walked = async (): Promise<number> => {
          const now = await remotePlayer(theirs);
          return Math.hypot(now.x - before.x, now.z - before.z);
        };
        // Every match has other crates and barrels, so one of the ways can be blocked.
        for (const key of ['KeyD', 'KeyA', 'KeyW', 'KeyS']) {
          await moss.mainWindow.keyboard.down(key);
          for (let i = 0; i < 20 && (await walked()) < 0.5; i++) {
            await moss.mainWindow.waitForTimeout(200);
          }
          await moss.mainWindow.keyboard.up(key);
          if ((await walked()) >= 0.5) break;
        }
        expect(await walked()).toBeGreaterThanOrEqual(0.5);
        console.log('walked', JSON.stringify(await both()));
        const score = await scoreOf(mine);
        const until = Date.now() + 40_000;
        while ((await scoreOf(mine)) === score && Date.now() < until) {
          await aimAtOther(mine);
          await moss.mainWindow.mouse.down();
          await moss.mainWindow.waitForTimeout(150);
          await moss.mainWindow.mouse.up();
          await moss.mainWindow.waitForTimeout(250);
        }
        await shot(`fight-${me}`);
        expect(await scoreOf(mine)).toBe(score + 1);
      });
    }

    await test.step('the match keeps its pace, also while the host looks at something else', async () => {
      const host = (await both()).findIndex((s) => s.role === 'host');
      const measure = async (name: string): Promise<number> => {
        const start = (await both())[1 - host].snapshotTick;
        const from = Date.now();
        await pageA.waitForTimeout(SAMPLE_SECONDS * 1000);
        const end = await both();
        const rate = (end[1 - host].snapshotTick - start) / ((Date.now() - from) / 1000);
        report[name] = { hostTicksPerSecondSeenByOther: Number(rate.toFixed(1)), stats: end };
        return rate;
      };
      expect.soft(await measure('visible')).toBeGreaterThan(55);
      await goHome(players[host].mainWindow);
      expect.soft(await measure('host-hidden')).toBeGreaterThan(55);
    });

    await test.step('one player leaves, and the other is told', async () => {
      const leaver = (await both()).findIndex((s) => s.role === 'client');
      await games[leaver].evaluate(() => document.exitPointerLock());
      const lobby = games[leaver].parentFrame()!;
      await lobby.locator('#leave').click();
      await expect(lobby.locator('#lobby')).toBeVisible();
      await expect(games[1 - leaver].locator('body')).toContainText('CONNECTION CLOSED', {
        timeout: 40_000,
      });
    });
  } catch (e) {
    for (const page of players.map((p) => p.mainWindow)) {
      const game = page.frames().find((f) => f.url().includes('game.html'));
      const state = await game
        ?.evaluate(
          'JSON.stringify([ironholdLocalMPStats(), keys, G.running, G.paused, player.pos, document.hasFocus()])',
        )
        .catch(String);
      console.log('state', state);
    }
    await shot('failed');
    throw e;
  } finally {
    console.log('REPORT', JSON.stringify(report, null, 1));
    fs.writeFileSync(testInfo.outputPath('report.json'), JSON.stringify(report, null, 2));
    await Promise.all(apps.map(closeMoss));
    await store.close();
  }
});
