import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readHideAddressSetting, writeHideAddressSetting } from './hideAddressSetting';

describe('the setting to hide my IP address', () => {
  let dir: string;
  beforeEach(() => (dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hide-address-'))));
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('is on until it is switched off', () => {
    expect(readHideAddressSetting(dir)).toBe(true);
    writeHideAddressSetting(dir, false);
    expect(readHideAddressSetting(dir)).toBe(false);
    writeHideAddressSetting(dir, true);
    expect(readHideAddressSetting(dir)).toBe(true);
  });

  it.each(['', 'null', '{"enabled":"no"}', '{'])('stays on with a damaged file: %s', (text) => {
    fs.writeFileSync(path.join(dir, 'hide-address.json'), text);
    expect(readHideAddressSetting(dir)).toBe(true);
  });
});
