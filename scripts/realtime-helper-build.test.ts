import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { realtimeHelperName, realtimeHelperTarget } from './realtime-helper-build.mjs';

const root = path.join(__dirname, '..');

describe('the realtime helper in the installers', () => {
  it('follows the architecture of node on macOS only', () => {
    expect(realtimeHelperTarget('darwin', 'x64')).toBe('x86_64-apple-darwin');
    expect(realtimeHelperTarget('darwin', 'arm64')).toBe('aarch64-apple-darwin');
    expect(realtimeHelperTarget('win32', 'x64')).toBeUndefined();
    expect(realtimeHelperTarget('linux', 'arm64')).toBeUndefined();
  });

  it('has the name that the app looks for', () => {
    const app = fs.readFileSync(path.join(root, 'src/main/realtime/wireUp.ts'), 'utf-8');
    for (const platform of ['win32', 'linux']) {
      expect(app).toContain(`'${realtimeHelperName(platform)}'`);
    }
  });

  it('is built for every installer', () => {
    const { scripts } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf-8'));
    expect(scripts['setup:release']).toContain('yarn build:realtime-helper');
  });
});
