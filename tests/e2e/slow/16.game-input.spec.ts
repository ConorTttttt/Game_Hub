import { expect, launchMoss, closeMoss, test } from '../fixtures/moss';
import { startToolCurationServer } from '../fixtures/toolCuration';
import { waitForState } from '../helpers/bootToReady';
import { createGroupFromMainDashboard, enterSpace } from '../helpers/groups';
import { gameFrame, REALTIME_BUILT, REALTIME_GAME } from '../helpers/realtimeGame';
import { installToolFromLibrary, openToolInGroup } from '../helpers/tools';

test.skip(!REALTIME_BUILT, 'Build services/realtime-helper and fixtures/realtime-game first');

test('a game can lock the mouse and go fullscreen after a click', async ({
  bootstrapSrv,
}, testInfo) => {
  test.setTimeout(180_000);
  const store = await startToolCurationServer(REALTIME_GAME);
  const moss = await launchMoss({
    profileName: `pw-game-input-${Date.now()}`,
    bootstrap: bootstrapSrv,
    toolCurationUrl: store.curationUrl,
  });
  const page = moss.mainWindow;
  try {
    await waitForState(page, ['Running']);
    await createGroupFromMainDashboard(page, { name: 'Harbour' });
    await enterSpace(page, 'Ada');
    await installToolFromLibrary(page, { toolName: REALTIME_GAME.title, groupName: 'Harbour' });
    await openToolInGroup(page, REALTIME_GAME.title);
    const game = await gameFrame(page);
    // Mouse lock needs a focused window.
    await moss.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].focus());
    for (const id of ['lock', 'fullscreen']) {
      const button = game.locator(`#${id}`);
      await button.click();
      await expect.soft(button, id).toHaveAttribute('data-result', 'works', { timeout: 5000 });
      console.log(
        id,
        await button.getAttribute('data-result'),
        'focus',
        await game.evaluate(() => document.hasFocus()),
      );
      await page.screenshot({ path: testInfo.outputPath(`${id}.png`) });
      await game.evaluate(async () => {
        document.exitPointerLock();
        if (document.fullscreenElement) await document.exitFullscreen();
      });
    }
  } finally {
    await closeMoss(moss);
    await store.close();
  }
});
