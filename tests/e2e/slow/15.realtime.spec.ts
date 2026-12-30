import fs from 'node:fs';
import type { Frame } from '@playwright/test';

import { closeMoss, expect, launchMoss, test, type LaunchedMoss } from '../fixtures/moss';
import { startToolCurationServer } from '../fixtures/toolCuration';
import { waitForState } from '../helpers/bootToReady';
import {
  createGroupFromMainDashboard,
  enterSpace,
  getCurrentGroupInviteLink,
  joinGroupByInviteLink,
} from '../helpers/groups';
import {
  allowRealtime,
  frameCount,
  gameFrame,
  join,
  leave,
  openWindow,
  play,
  REALTIME_BUILT,
  REALTIME_GAME,
  summarize,
  type Summary,
} from '../helpers/realtimeGame';
import { goHome } from '../helpers/settings';
import { expectPeerCount, installToolFromLibrary, openToolInGroup } from '../helpers/tools';

const NETWORK_TIMEOUT = 120_000;
const SECONDS = 10;
/** The length of the two direct matches; raise it for a measurement worth quoting. */
const DIRECT_SECONDS = Number(process.env.REALTIME_SECONDS ?? SECONDS);

test.skip(!REALTIME_BUILT, 'Build services/realtime-helper and fixtures/realtime-game first');

test('two players exchange 60 packets a second over MoQ', async ({ bootstrapSrv }, testInfo) => {
  test.setTimeout(560_000);
  const store = await startToolCurationServer(REALTIME_GAME);
  const apps: LaunchedMoss[] = [];
  const report: Record<string, unknown> = {};
  const launch = async (name: string): Promise<LaunchedMoss> => {
    const moss = await launchMoss({
      profileName: `pw-realtime-${name}-${Date.now()}`,
      bootstrap: bootstrapSrv,
      toolCurationUrl: store.curationUrl,
    });
    apps.push(moss);
    await waitForState(moss.mainWindow, ['Running']);
    await allowRealtime(moss);
    return moss;
  };
  const match = async (
    name: string,
    players: [Frame, Frame],
    opts: {
      where?: 'page' | 'worker';
      seconds?: number;
      relayOnly?: boolean;
      during?: () => Promise<void>;
    } = {},
  ): Promise<[Summary, Summary]> => {
    const agents = await Promise.all(players.map((p) => join(p, name, opts.relayOnly)));
    expect(agents[0]).not.toBe(agents[1]);
    const playing = Promise.all(
      players.map((p) => play(p, opts.seconds ?? SECONDS, opts.where ?? 'page')),
    );
    await opts.during?.();
    const [a, b] = await playing;
    await Promise.all(players.map(leave));
    const summary: [Summary, Summary] = [summarize(a, b), summarize(b, a)];
    report[name] = summary;
    console.log(name, JSON.stringify(summary));
    for (const r of [a, b]) {
      expect(r.reliableInOrder).toBe(true);
      expect(r.reliableReceived).toBe(r.sent / 10);
    }
    return summary;
  };

  try {
    const [A, B] = await Promise.all([launch('ada'), launch('bo')]);
    const [pageA, pageB] = [A.mainWindow, B.mainWindow];
    await createGroupFromMainDashboard(pageA, { name: 'Harbour' });
    await enterSpace(pageA, 'Ada');
    const invite = await getCurrentGroupInviteLink(pageA);
    await installToolFromLibrary(pageA, { toolName: REALTIME_GAME.title, groupName: 'Harbour' });
    await openToolInGroup(pageA, REALTIME_GAME.title);
    await joinGroupByInviteLink(pageB, invite);
    await enterSpace(pageB, 'Bo');
    await expectPeerCount(pageA, 2, NETWORK_TIMEOUT);
    await pageB
      .locator('party-overview joinable-game-card')
      .getByRole('button', { name: 'Install' })
      .click({ timeout: NETWORK_TIMEOUT });
    const players: [Frame, Frame] = [await gameFrame(pageA), await gameFrame(pageB)];

    await test.step('direct, from the page', async () => {
      const [a] = await match('direct-page', players, { seconds: DIRECT_SECONDS });
      expect(a.path).toBe('direct');
      expect(a.lossPercent).toBeLessThan(1);
      expect(a.medianMs).toBeLessThan(20);
    });
    await test.step('direct, from a Web Worker', async () => {
      const [a] = await match('direct-worker', players, {
        where: 'worker',
        seconds: DIRECT_SECONDS,
      });
      expect(a.lossPercent).toBeLessThan(1);
    });
    await test.step('through the relay alone', async () => {
      const [a] = await match('relay-page', players, { relayOnly: true });
      expect(a.path).toBe('relay');
    });
    await test.step('the match goes on while the game is hidden', async () => {
      for (const where of ['page', 'worker'] as const) {
        const [a] = await match(`hidden-${where}`, players, {
          where,
          during: async () => {
            await pageA.waitForTimeout(2000);
            await goHome(pageA);
            const before = await frameCount(players[0]);
            await pageA.waitForTimeout(3000);
            report[`hidden-${where}-animation-frames-in-3s`] =
              (await frameCount(players[0])) - before;
          },
        });
        // Chromium slows the timers of a hidden page down, so only a worker keeps time.
        if (where === 'worker') expect.soft(a.slowestSecond).toBeGreaterThan(50);
        await pageA.locator('groups-sidebar group-sidebar-button').first().click();
        await openToolInGroup(pageA, REALTIME_GAME.title);
        expect(await gameFrame(pageA)).toBe(players[0]);
      }
    });
    await test.step('the window is hidden', async () => {
      const hide = (on: boolean): Promise<void> =>
        A.app.evaluate(({ BrowserWindow }, hidden) => {
          for (const w of BrowserWindow.getAllWindows()) {
            if (hidden) w.hide();
            else w.show();
          }
        }, on);
      await match('window-hidden', players, {
        during: async () => {
          await pageA.waitForTimeout(1000);
          await hide(true);
        },
      });
      await hide(false);
    });
    await test.step('a game in a window of its own', async () => {
      const opened = A.app.waitForEvent('window');
      await openWindow(players[0]);
      const own = await gameFrame(await opened);
      await match('own-window', [own, players[1]]);
    });
    await pageA.screenshot({ path: testInfo.outputPath('a.png') });
  } catch (e) {
    for (const [i, moss] of apps.entries()) {
      await moss.mainWindow.screenshot({ path: testInfo.outputPath(`failed-${i}.png`) });
    }
    throw e;
  } finally {
    console.log('REPORT', JSON.stringify(report, null, 1));
    fs.writeFileSync(testInfo.outputPath('report.json'), JSON.stringify(report, null, 2));
    await Promise.all(apps.map(closeMoss));
    await store.close();
  }
});
