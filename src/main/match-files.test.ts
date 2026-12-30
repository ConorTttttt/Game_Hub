import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MatchFiles } from './match-files';

let folder: string;
beforeEach(() => (folder = fs.mkdtempSync(path.join(os.tmpdir(), 'matches-'))));
afterEach(() => fs.rmSync(folder, { recursive: true }));

describe('signing results', () => {
  it('proves who signed which text', () => {
    const files = new MatchFiles(folder);
    const signature = files.sign('Rowan won');
    expect(MatchFiles.verify('Rowan won', signature, files.publicKey())).toBe(true);
    expect(MatchFiles.verify('Freya won', signature, files.publicKey())).toBe(false);
  });

  it('keeps the key across restarts, readable only by its owner', () => {
    const key = new MatchFiles(folder).publicKey();
    expect(new MatchFiles(folder).publicKey()).toBe(key);
    if (process.platform !== 'win32') {
      expect(fs.statSync(path.join(folder, 'match-key.pem')).mode & 0o777).toBe(0o600);
    }
  });

  it('refuses malformed keys and signatures from others', () => {
    const files = new MatchFiles(folder);
    expect(MatchFiles.verify('x', files.sign('x'), 'not a key')).toBe(false);
    expect(MatchFiles.verify('x', '', files.publicKey())).toBe(false);
  });
});

describe('the saved history', () => {
  it('comes back as it was saved', () => {
    const files = new MatchFiles(folder);
    expect(files.load()).toBeUndefined();
    files.save('{"records":[]}');
    expect(files.load()).toBe('{"records":[]}');
  });

  it('puts a damaged file aside instead of losing it', () => {
    const files = new MatchFiles(folder);
    files.save('{"records":[');
    expect(files.load()).toBeUndefined();
    expect(fs.readdirSync(folder).some((name) => name.includes('damaged'))).toBe(true);
  });
});
