import fs from 'node:fs';
import type { Page } from '@playwright/test';
import { test, expect, launchMoss, closeMoss, LaunchedMoss } from '../fixtures/moss';
import { waitForState } from '../helpers/bootToReady';
import { goOnline, openFriends } from '../helpers/lobby';

/** Writes the picture on a canvas as a video that Chromium can use as a camera. */
async function writeCameraVideo(page: Page, png: Buffer, file: string) {
  const width = 640;
  const height = 480;
  const luma = await page.evaluate(
    async ({ url, width, height }) => {
      const picture = new Image();
      picture.src = url;
      await picture.decode();
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d')!;
      context.fillStyle = '#777';
      context.fillRect(0, 0, width, height);
      // Held a little askew and off the center, as a person would.
      context.translate(width * 0.55, height * 0.5);
      context.rotate(0.12);
      context.drawImage(picture, -170, -170, 340, 340);
      const { data } = context.getImageData(0, 0, width, height);
      return Array.from({ length: width * height }, (_, i) => data[i * 4]);
    },
    { url: `data:image/png;base64,${png.toString('base64')}`, width, height },
  );
  const frame = Buffer.concat([
    Buffer.from('FRAME\n'),
    Buffer.from(luma),
    Buffer.alloc((width * height) / 2, 128),
  ]);
  const header = Buffer.from(`YUV4MPEG2 W${width} H${height} F10:1 Ip A1:1 C420jpeg\n`);
  fs.writeFileSync(file, Buffer.concat([header, ...Array<Buffer>(10).fill(frame)]));
}

test('two players become friends with a code from the camera and one from a picture', async ({
  bootstrapSrv,
}, testInfo) => {
  test.setTimeout(400_000);
  const camera = testInfo.outputPath('camera.y4m');
  const apps: LaunchedMoss[] = [];
  const launch = async (name: string, extraArgs: string[] = []) => {
    const app = await launchMoss({
      profileName: `pw-codes-${name}-${Date.now()}`,
      bootstrap: bootstrapSrv,
      extraArgs,
    });
    apps.push(app);
    await waitForState(app.mainWindow, ['Running']);
    return app;
  };
  const shot = (page: Page, name: string) =>
    page.screenshot({ path: testInfo.outputPath(`${name}.png`) });
  const openCodes = async ({ mainWindow }: LaunchedMoss) => {
    const friends = await openFriends(mainWindow);
    await friends.getByRole('button', { name: 'Friend codes' }).click();
    const dialog = friends.locator('friend-code-dialog');
    await expect(dialog.getByText('Your code')).toBeVisible();
    return { friends, dialog };
  };
  const savePicture = async (moss: LaunchedMoss, name: string) => {
    const file = testInfo.outputPath(name);
    await moss.app.evaluate(({ session }, path) => {
      session.defaultSession.once('will-download', (_e, item) => item.setSavePath(path));
    }, file);
    await moss.mainWindow
      .locator('friend-code-dialog')
      .getByRole('button', { name: 'Save picture' })
      .click();
    await expect.poll(() => fs.existsSync(file) && fs.statSync(file).size).toBeGreaterThan(0);
    return file;
  };

  try {
    const [rowan, freya] = await Promise.all([
      launch('rowan', [
        '--use-fake-device-for-media-stream',
        `--use-file-for-fake-video-capture=${camera}`,
      ]),
      launch('freya'),
    ]);
    const [A, B] = [rowan.mainWindow, freya.mainWindow];
    await goOnline(A, 'Rowan');
    await goOnline(B, 'Freya');
    const a = await openCodes(rowan);
    const b = await openCodes(freya);
    await B.waitForTimeout(500);
    await shot(B, '1-codes');

    await test.step('a wrong text is refused', async () => {
      await a.dialog.getByLabel('Their code as text').fill('hello');
      await a.dialog.getByRole('button', { name: 'Add', exact: true }).click();
      await expect(a.dialog.getByRole('alert')).toContainText('not a friend code');
    });

    await test.step('Rowan scans the code of Freya', async () => {
      const code = await savePicture(freya, 'code-freya.png');
      await writeCameraVideo(A, fs.readFileSync(code), camera);
      const saved = await savePicture(rowan, 'code-rowan.png');
      expect(fs.readFileSync(saved)).not.toEqual(fs.readFileSync(code));
      await a.dialog.getByRole('button', { name: 'Scan with camera' }).click();
      await shot(A, '2-camera');
      const waiting = a.friends.locator('.friend', { hasText: 'Freya' });
      await expect(waiting).toContainText('Waiting for them to accept', { timeout: 30_000 });
      // The camera goes off with the dialog.
      await expect(a.dialog.locator('qr-camera')).toHaveCount(0);
      const request = B.locator('lobby-requests .request', { hasText: 'Rowan' });
      await expect(request).toBeVisible({ timeout: 120_000 });
    });

    await test.step('Freya opens a picture of the code of Rowan, which is a yes', async () => {
      await b.dialog.locator('#picture').setInputFiles(testInfo.outputPath('code-rowan.png'));
      for (const [friends, other] of [
        [b.friends, 'Rowan'],
        [a.friends, 'Freya'],
      ] as const) {
        await expect(friends.locator('.friend.online', { hasText: other })).toBeVisible({
          timeout: 60_000,
        });
      }
      await expect(B.locator('lobby-requests .request')).toHaveCount(0);
      await shot(B, '3-friends');
    });
  } catch (e) {
    for (const [i, app] of apps.entries()) await shot(app.mainWindow, `failed-${i}`);
    throw e;
  } finally {
    for (const app of apps) await closeMoss(app);
  }
});
