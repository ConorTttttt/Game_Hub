import { expect, Page } from '@playwright/test';
import { test, launchMoss, closeMoss, LaunchedMoss } from '../fixtures/moss';
import { waitForState } from '../helpers/bootToReady';
import {
  createGroupFromMainDashboard,
  enterSpace,
  getCurrentGroupInviteLink,
  joinGroupByInviteLink,
} from '../helpers/groups';

// Chromium replaces the microphone by a device that beeps once per second.
const FAKE_MICROPHONE = [
  '--use-fake-device-for-media-stream',
  '--use-fake-ui-for-media-stream',
  // Two agents on one machine reach each other by their local addresses.
  '--disable-features=WebRtcHideLocalIpsWithMdns',
];

const members = (page: Page) => page.locator('voice-party .member');
const joinVoice = (page: Page) =>
  page.locator('voice-party').getByRole('button', { name: 'Join voice' });

// why: covers what unit tests cannot: voice signals over two real conductors,
// a WebRTC connection between two Electron processes, and real audio in it.
test('two members hear each other in voice', async ({ bootstrapSrv }, testInfo) => {
  test.setTimeout(600_000);
  const launched: LaunchedMoss[] = [];
  const launch = async (name: string) => {
    const moss = await launchMoss({
      profileName: `pw-voice-${name}-${testInfo.workerIndex}-${Date.now()}`,
      bootstrap: bootstrapSrv,
      extraArgs: FAKE_MICROPHONE,
    });
    launched.push(moss);
    await waitForState(moss.mainWindow, ['Running']);
    return moss.mainWindow;
  };

  try {
    const ann = await launch('ann');
    await createGroupFromMainDashboard(ann, { name: 'Voice Party' });
    await enterSpace(ann, 'Ann');
    const link = await getCurrentGroupInviteLink(ann);
    const ben = await launch('ben');
    await joinGroupByInviteLink(ben, link);
    await enterSpace(ben, 'Ben');

    await joinVoice(ann).click();
    // Ben sees that Ann is in voice before he joins.
    await expect(members(ben)).toHaveCount(1, { timeout: 120_000 });
    await joinVoice(ben).click();
    for (const page of [ann, ben]) {
      await expect(members(page)).toHaveCount(2);
      await expect(page.locator('voice-party .connecting')).toHaveCount(0, { timeout: 60_000 });
    }

    // Nobody talks until a microphone is turned on.
    await ben.waitForTimeout(3000);
    await expect(ben.locator('voice-party .talking')).toHaveCount(0);

    // The noise filter runs in the built app. It would take the beeps of the fake
    // microphone for noise, so it is off for the rest of the call.
    const warnings: string[] = [];
    ann.on('console', (message) => warnings.push(message.text()));
    const micLabel = () =>
      ann.evaluate(() => {
        const app = document.querySelector('moss-app') as unknown as {
          _mossStore: { voice: { mic: { currentTrack: MediaStreamTrack | null } } };
        };
        return app._mossStore.voice.mic.currentTrack?.label;
      });
    await ann.getByRole('button', { name: 'Turn microphone on' }).click();
    await expect.poll(micLabel).toBe('MediaStreamAudioDestinationNode');
    expect(warnings.filter((text) => text.includes('noise filter'))).toEqual([]);
    const openVoiceSettings = () =>
      ann.locator('voice-party').getByRole('button', { name: 'Microphone and speaker' }).click();
    await openVoiceSettings();
    await ann.locator('voice-device-settings sl-switch').click();
    await expect.poll(micLabel).toMatch(/Fake/);
    await ann.keyboard.press('Escape');
    // The other member, not Ben himself, is shown as talking.
    await expect(members(ben).nth(1)).toHaveClass(/talking/, { timeout: 20_000 });

    // The higher bitrate and the protection against lost packets are in use.
    const sent = await ann.evaluate(async () => {
      const app = document.querySelector('moss-app') as unknown as {
        _mossStore: { voice: { calls: Map<string, { pc: RTCPeerConnection }> } };
      };
      const [{ pc }] = app._mossStore.voice.calls.values();
      const stats: Array<Record<string, unknown>> = [...(await pc.getStats()).values()];
      const firstCodec = pc.remoteDescription!.sdp.match(/m=audio \d+ \S+ (\d+)/)![1];
      return {
        bitrate: stats.find(({ type }) => type === 'outbound-rtp')?.targetBitrate,
        redundant: pc.remoteDescription!.sdp.includes(`a=rtpmap:${firstCodec} red/48000`),
      };
    });
    expect(sent).toEqual({ bitrate: 48_000, redundant: true });

    // Ben turns Ann down to nothing, and still sees that she talks.
    await ben.locator('voice-party').getByRole('button', { name: 'Volume' }).click();
    const volume = ben.locator('voice-party sl-range').getByRole('slider');
    await volume.press('Home');
    await expect(ben.locator('voice-party')).toContainText('Volume for you: 0%');
    await expect(members(ben).nth(1)).toHaveClass(/talking/, { timeout: 20_000 });
    await volume.press('End');
    await expect(ben.locator('voice-party')).toContainText('Volume for you: 200%');
    await ben.screenshot({ path: testInfo.outputPath('volume.png') });

    // Ann changes to another microphone and speaker during the call.
    await ann
      .locator('voice-party')
      .getByRole('button', { name: 'Microphone and speaker' })
      .click();
    const devices = ann.locator('voice-device-settings');
    const microphone = devices.locator('select').first();
    await microphone.selectOption({ index: 2 });
    await devices.locator('select').last().selectOption({ index: 1 });
    const chosen = await microphone.locator('option:checked').innerText();
    await expect.poll(micLabel).toBe(chosen.trim());
    await devices.getByRole('button', { name: 'Test microphone and speaker' }).click();
    await expect(devices.getByRole('button', { name: 'Playing it back...' })).toBeVisible({
      timeout: 15_000,
    });
    await ann.screenshot({ path: testInfo.outputPath('voice-settings.png') });
    await expect(devices.getByRole('button', { name: 'Test microphone and speaker' })).toBeEnabled({
      timeout: 15_000,
    });
    await expect(devices.locator('.error')).toHaveCount(0);
    await ann.keyboard.press('Escape');
    // Ben still hears Ann through the new microphone, and not when it is off.
    await ann.getByRole('button', { name: 'Turn microphone off' }).click();
    await expect(members(ben).nth(1)).not.toHaveClass(/talking/, { timeout: 20_000 });
    await ann.getByRole('button', { name: 'Turn microphone on' }).click();
    await expect.poll(micLabel).toBe(chosen.trim());
    await expect(members(ben).nth(1)).toHaveClass(/talking/, { timeout: 20_000 });

    // why: Playwright's keyboard skips the main process, which follows this key.
    const pushToTalkKey = (type: 'keyDown' | 'keyUp') =>
      launched[0].app.evaluate(({ BrowserWindow }, t) => {
        const main = BrowserWindow.getAllWindows().find((w) =>
          w.webContents.getURL().includes('admin.renderer/index.html'),
        );
        main!.webContents.sendInputEvent({ type: t, keyCode: '`' });
      }, type);

    // With push-to-talk the microphone sends silence until the key is held.
    await ann.locator('voice-party').getByLabel('Push to talk').check();
    await ben.waitForTimeout(1500);
    let heard = false;
    for (let i = 0; i < 15; i++) {
      heard ||= (await ben.locator('voice-party .member.talking').count()) > 0;
      await ben.waitForTimeout(200);
    }
    expect(heard).toBe(false);
    await pushToTalkKey('keyDown');
    await expect(members(ben).nth(1)).toHaveClass(/talking/, { timeout: 20_000 });
    await pushToTalkKey('keyUp');
    await expect(members(ben).nth(1)).not.toHaveClass(/talking/, { timeout: 20_000 });

    // Adding a game replaces the group stores. The call must go on.
    await ann.evaluate(async () => {
      const app = document.querySelector('moss-app') as unknown as {
        _mossStore: { groupStores: { reload(): Promise<void> } };
      };
      await app._mossStore.groupStores.reload();
    });
    await pushToTalkKey('keyDown');
    await expect(members(ben).nth(1)).toHaveClass(/talking/, { timeout: 20_000 });
    await pushToTalkKey('keyUp');
    // Longer than a member stays listed without a sign of life.
    await ann.waitForTimeout(20_000);
    await expect(members(ben)).toHaveCount(2);
    await expect(ben.locator('voice-party .connecting')).toHaveCount(0);
    await ben.screenshot({ path: testInfo.outputPath('in-voice.png') });

    // The controls stay in reach outside of the group.
    await ann.locator('main-dashboard .home-button').click();
    await ann.screenshot({ path: testInfo.outputPath('controls-at-home.png') });
    await ann.getByRole('button', { name: 'Leave voice' }).click();
    await expect(members(ben)).toHaveCount(1, { timeout: 20_000 });
  } finally {
    for (const moss of launched) await closeMoss(moss);
  }
});
