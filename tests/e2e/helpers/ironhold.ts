import fs from 'node:fs';
import path from 'node:path';
import { expect, type Frame, type Page } from '@playwright/test';

/**
 * Operation Ironhold, packed by `node tools/build-hub.mjs` in its own repository.
 * IRONHOLD_WEBHAPP names the file; a run without it skips.
 */
export const IRONHOLD = {
  webhappPath: process.env.IRONHOLD_WEBHAPP ?? '',
  title: 'Operation Ironhold',
};
export const IRONHOLD_BUILT =
  fs.existsSync(IRONHOLD.webhappPath) &&
  fs.existsSync(
    path.join(__dirname, '../../../services/realtime-helper/target/release/realtime-helper'),
  );

/** What the game reports about its own match. */
export interface MatchStats {
  role: 'host' | 'client';
  transport: string;
  connected: boolean;
  state: string;
  matchLoop: string | null;
  rttMs: number | null;
  frameP95Ms: number | null;
  snapshotIntervalP95Ms: number | null;
  snapshotAgeMs: number | null;
  snapshotTick: number;
  hostTick: number | null;
  correctionP95: number | null;
  largeCorrections: number;
  remoteDelayMs: number | null;
  clockDroppedSeconds: number;
}

interface Pose {
  x: number;
  y: number;
  z: number;
  hp: number;
  alive: boolean;
}

/** The first screen, where players challenge each other. */
export async function lobbyFrame(page: Page): Promise<Frame> {
  return frameWith(page, (f) => f.locator('#lobby').isVisible());
}

/** The game itself, once two players are connected. */
export async function matchFrame(page: Page): Promise<Frame> {
  return frameWith(page, async (f) => f.url().includes('game.html') && (await stats(f)) !== null);
}

async function frameWith(page: Page, fits: (f: Frame) => Promise<boolean>): Promise<Frame> {
  let found: Frame | undefined;
  await expect
    .poll(
      async () => {
        for (const frame of page.frames()) {
          if (!frame.url().startsWith('applet://')) continue;
          if (await fits(frame).catch(() => false)) found = frame;
        }
        return !!found;
      },
      { timeout: 90_000 },
    )
    .toBe(true);
  return found!;
}

export const stats = (frame: Frame): Promise<MatchStats | null> =>
  frame.evaluate(
    () =>
      (window as unknown as { ironholdLocalMPStats?: () => MatchStats }).ironholdLocalMPStats?.() ??
      null,
  );

/** The other player, as the latest state in this game has them. */
export const remotePlayer = (frame: Frame): Promise<Pose> =>
  frame.evaluate('(({x,y,z,hp,alive})=>({x,y,z,hp,alive}))(localMP.remoteState())');

export const scoreOf = (frame: Frame): Promise<number> => frame.evaluate('localMP.localScore()');

/** Turns the view towards the other player's chest, as a hand on the mouse would. */
export const aimAtOther = (frame: Frame): Promise<void> =>
  frame.evaluate(`(() => {
    const t = localMP.remoteState(), dx = t.x - player.pos.x, dz = t.z - player.pos.z;
    player.yaw = Math.atan2(-dx, -dz);
    player.pitch = Math.atan2(t.y + 1.08 - (player.pos.y + 1.58), Math.hypot(dx, dz));
  })()`);
