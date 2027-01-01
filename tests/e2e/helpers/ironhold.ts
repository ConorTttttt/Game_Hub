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

/** Draws 3D on the processor, for a machine without a graphics card. */
export const DRAW_ON_PROCESSOR = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
/** A full picture takes half a second that way; the game needs 12 a second. */
const SMALL_PICTURE = { width: '360px', height: '260px', top: '60px' };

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

/** The first screen, where the players of a match meet. */
export async function lobbyFrame(page: Page): Promise<Frame> {
  return frameWith(page, (f) => f.locator('#lobby').isVisible());
}

/** The game itself, once the players are connected. */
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

export const scoreOf = (frame: Frame): Promise<number> => frame.evaluate('localMP.scores().us');

/**
 * One step towards the other player, around the crates and containers. Shoots when nothing is
 * in the way, or just stands there.
 */
export const huntOther = (frame: Frame, shoot = true): Promise<void> =>
  frame.evaluate(`(() => {
    setPadPlay(true); resumePlay(); release('Mouse0');
    const t = localMP.remoteState(), from = player.pos, CELL = 1, REACH = 45;
    if (!t?.alive || player.dead) return release('KeyW');
    const dx = t.x - from.x, dz = t.z - from.z, far = Math.hypot(dx, dz);
    const look = (x, z) => { player.yaw = Math.atan2(-x, -z); };
    let open = far < 25;
    for (let d = 1; open && d < far - 1; d += 0.5)
      open = !blocked(from.x + (dx * d) / far, from.z + (dz * d) / far, 0.3, 1.7, 0.15);
    if (open) {
      release('KeyW'); look(dx, dz);
      player.pitch = Math.atan2(t.y + 1.08 - (from.y + 1.58), far);
      if (${shoot}) press('Mouse0');
      return;
    }
    // The shortest way from them to me, over squares where a player fits.
    const key = (x, z) => x + ',' + z, cell = (v) => Math.round(v / CELL);
    const goal = key(cell(from.x), cell(from.z)), next = new Map(), queue = [];
    // Somebody beside a crate can stand between two squares that are both too close to it.
    for (let u = -2; u <= 2; u++) for (let v = -2; v <= 2; v++) {
      const [x, z] = [cell(t.x) + u, cell(t.z) + v];
      if ((u || v) && blocked(x * CELL, z * CELL, 0.5, 1.7, 0.5)) continue;
      next.set(key(x, z), [t.x / CELL, t.z / CELL]); queue.push([x, z]);
    }
    while (queue.length && !next.has(goal)) {
      const [x, z] = queue.shift();
      for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const [u, v] = [x + a, z + b], k = key(u, v);
        if (next.has(k) || Math.abs(u) > REACH || Math.abs(v) > REACH) continue;
        if (k !== goal && blocked(u * CELL, v * CELL, 0.5, 1.7, 0.5)) continue;
        next.set(k, [x, z]); queue.push([u, v]);
      }
    }
    const step = next.get(goal);
    if (!step) return;
    look(step[0] * CELL - from.x, step[1] * CELL - from.z); press('KeyW');
  })()`);

/** Brings every player from the start page into the match, with a picture small enough to draw. */
export async function startPlaying(games: Frame[]): Promise<void> {
  for (const game of games) {
    // The lightest graphics: without a graphics card, the others draw too few frames.
    await game.locator('#startScreen [data-graphics="low"]').click();
    await game.locator('#startScreen .cta').click();
    await game.locator('#deployBtn').click();
    await game.locator('#mpReady').click();
  }
  await expect
    .poll(async () => Promise.all(games.map(async (f) => (await stats(f))?.state)), {
      timeout: 60_000,
    })
    .toEqual(games.map(() => 'playing'));
  for (const game of games) {
    await game.parentFrame()!.evaluate((size) => {
      Object.assign(document.querySelector('iframe')!.style, size);
    }, SMALL_PICTURE);
  }
}

/** Goes from the countdown into the match. */
export async function enter(game: Frame): Promise<void> {
  await expect(async () => {
    await game.locator('#mpReady').click({ timeout: 2000 });
    await expect(game.locator('#mpLobby')).toBeHidden({ timeout: 1000 });
  }).toPass({ timeout: 30_000 });
}
