import fs from 'node:fs';
import path from 'node:path';
import { expect, type Frame, type Page } from '@playwright/test';

import type { LaunchedMoss } from '../fixtures/moss';
import { goHome } from './settings';
import type { MatchResult } from '../fixtures/realtime-game/src/match';

export const REALTIME_GAME = {
  webhappPath: path.join(__dirname, '../fixtures/realtime-game/realtime-game.webhapp'),
  title: 'Realtime Game',
};

export const REALTIME_HELPER = path.join(
  __dirname,
  '../../../services/realtime-helper/target/release/realtime-helper',
);

/** The native helper and the packed game take minutes to build, so a run without them skips. */
export const REALTIME_BUILT = [REALTIME_GAME.webhappPath, REALTIME_HELPER].every((file) =>
  fs.existsSync(file),
);

/** The part of the test game's `window.game` that the tests call. */
interface GameWindow {
  game: {
    join(match: string, relayOnly?: boolean): Promise<string>;
    tryOffer(offer: string): Promise<string>;
    play(seconds: number, where: 'page' | 'worker'): Promise<MatchResult>;
    leave(): Promise<void>;
    openWindow(): Promise<void>;
    frameCount(): number;
  };
}

/** Switches the service on in the Services dialog, and answers its permission dialog with Allow. */
export async function allowRealtime(moss: LaunchedMoss): Promise<void> {
  const page = moss.mainWindow;
  await goHome(page);
  await page.getByRole('button', { name: 'Services' }).first().click();
  const panel = page.locator('moss-services-panel');
  const entry = panel.locator('.service-nav-item', { hasText: 'Game Connections' });
  await entry.click();
  await panel.locator('moss-realtime-service sl-switch').click();
  await expect(entry).toContainText('On');
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await moss.app.evaluate(({ dialog }) => {
    dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false });
  });
}

export async function gameFrame(page: Page): Promise<Frame> {
  const find = async (): Promise<Frame | undefined> => {
    for (const frame of page.frames()) {
      if (!frame.url().startsWith('applet://')) continue;
      const ready = await frame.evaluate(() => 'game' in window).catch(() => false);
      if (ready) return frame;
    }
    return undefined;
  };
  await expect.poll(async () => !!(await find()), { timeout: 60_000 }).toBe(true);
  return (await find())!;
}

export const join = (frame: Frame, match: string, relayOnly = false): Promise<string> =>
  frame.evaluate(([m, r]) => (window as unknown as GameWindow).game.join(m, r), [
    match,
    relayOnly,
  ] as const);

export const play = (
  frame: Frame,
  seconds: number,
  where: 'page' | 'worker',
): Promise<MatchResult> =>
  frame.evaluate(([s, w]) => (window as unknown as GameWindow).game.play(s, w), [
    seconds,
    where,
  ] as const);

export const leave = (frame: Frame): Promise<void> =>
  frame.evaluate(() => (window as unknown as GameWindow).game.leave());

export const openWindow = (frame: Frame): Promise<void> =>
  frame.evaluate(() => (window as unknown as GameWindow).game.openWindow());

export const frameCount = (frame: Frame): Promise<number> =>
  frame.evaluate(() => (window as unknown as GameWindow).game.frameCount());

export interface Summary {
  samples: number;
  medianMs: number;
  p99Ms: number;
  maxMs: number;
  sent: number;
  /** Sent before the other player listened. */
  missedAtStart: number;
  /** Sent later and never received. */
  lost: number;
  lossPercent: number;
  longestGapMs: number;
  slowestSecond: number;
  path?: string;
}

/** One player's view: its round trips, and how much of what it sent the other one got. */
export function summarize(mine: MatchResult, theirs: MatchResult): Summary {
  const sorted = [...mine.rtts].sort((a, b) => a - b);
  const at = (q: number): number =>
    Number((sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))] ?? NaN).toFixed(2));
  const lost = mine.sent - theirs.missedAtStart - theirs.received;
  return {
    samples: sorted.length,
    medianMs: at(0.5),
    p99Ms: at(0.99),
    maxMs: at(1),
    sent: mine.sent,
    missedAtStart: theirs.missedAtStart,
    lost,
    lossPercent: Number(((100 * lost) / mine.sent).toFixed(3)),
    longestGapMs: Math.round(mine.longestGapMs),
    slowestSecond: Math.min(...mine.sentPerSecond),
    path: mine.path,
  };
}
