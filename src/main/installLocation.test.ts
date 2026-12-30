import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import yaml from 'js-yaml';
import { fileURLToPath } from 'url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

interface BuildConfig {
  appId: string;
  productName: string;
  win: { executableName?: string };
  mac: { executableName?: string; extendInfo?: unknown };
  nsis: { shortcutName?: string; uninstallDisplayName?: string };
  linux: { desktop?: { entry?: { Name?: string } } };
}

const buildConfig = yaml.load(
  fs.readFileSync(path.join(repoRoot, 'electron-builder.yml'), 'utf-8'),
) as BuildConfig;
const packageJson = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf-8'));

/**
 * Game Hub is installed next to Moss, which it is built on. Everything that the
 * installers and the OS key an app on has to differ from Moss, or the two overwrite
 * each other's files, data or links.
 */
describe('install identity', () => {
  it('no identifier or label is one of Moss', () => {
    const names = [
      packageJson.name,
      buildConfig.appId,
      buildConfig.productName,
      buildConfig.win.executableName,
      buildConfig.mac.executableName,
      buildConfig.nsis.shortcutName,
      buildConfig.nsis.uninstallDisplayName,
      buildConfig.linux.desktop?.entry?.Name,
    ];
    for (const name of names) expect(name).toMatch(/game ?hub$/i);
  });

  /** The package name is the data folder and the deb package, productName is the /opt folder. */
  it('names that become path segments are plain slugs', () => {
    expect(packageJson.name).toBe('gamehub');
    expect(buildConfig.productName).toBe('gamehub');
  });

  it('launcher and uninstall labels are readable', () => {
    expect(buildConfig.linux.desktop?.entry?.Name).toBe('Game Hub');
    expect(buildConfig.nsis.shortcutName).toBe('Game Hub');
    expect(buildConfig.nsis.uninstallDisplayName).toBe('Game Hub');
  });

  it('updates come from the releases of this repository', () => {
    const main = fs.readFileSync(path.join(repoRoot, 'src/main/index.ts'), 'utf-8');
    const repository = (packageJson.repository as string).replace('github:', '');
    expect(main).toContain(`https://github.com/${repository}/releases/latest/download`);
    expect(main).not.toContain('lightningrodlabs/moss/releases');
  });

  it('feedback does not go to the issue tracker of Moss', () => {
    const config = JSON.parse(fs.readFileSync(path.join(repoRoot, 'moss.config.json'), 'utf-8'));
    expect(config.feedbackWorkerUrl).toBeUndefined();
  });

  /**
   * electron-builder copies extendInfo into Info.plist with Object.assign, so a YAML list
   * of single-key maps lands under the keys "0", "1", ... and the usage descriptions that
   * macOS requires for camera and microphone access never reach the plist.
   */
  it('mac Info.plist additions are a map of plist keys', () => {
    const extendInfo = buildConfig.mac.extendInfo;
    expect(Array.isArray(extendInfo)).toBe(false);
    expect(Object.keys(extendInfo as Record<string, unknown>)).toEqual(
      expect.arrayContaining([
        'NSCameraUsageDescription',
        'NSMicrophoneUsageDescription',
        'NSAudioCaptureUsageDescription',
      ]),
    );
  });

  /**
   * macOS shows productName in the menu bar and Electron locates its helper bundles by
   * it. The mac build
   * scripts override productName on the command line; the deb build must not.
   */
  describe('per-platform build scripts', () => {
    const scripts = packageJson.scripts as Record<string, string>;
    const buildScripts = Object.entries(scripts).filter(([, cmd]) =>
      cmd.includes('electron-builder --'),
    );

    it('mac builds present the app as Game Hub', () => {
      const macScripts = buildScripts.filter(([, cmd]) => cmd.includes('--mac'));
      expect(macScripts.length).toBeGreaterThan(0);
      for (const [, cmd] of macScripts) {
        expect(cmd).toContain('-c.productName="Game Hub"');
      }
    });

    it('linux builds keep the slug as productName', () => {
      const linuxScripts = buildScripts.filter(([, cmd]) => cmd.includes('--linux'));
      expect(linuxScripts.length).toBeGreaterThan(0);
      for (const [, cmd] of linuxScripts) {
        expect(cmd).not.toContain('productName');
      }
    });
  });
});
