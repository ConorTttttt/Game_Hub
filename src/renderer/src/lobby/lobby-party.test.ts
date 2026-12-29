import { deriveToolCompatibilityId } from '@theweave/utils';
import { describe, expect, it, vi } from 'vitest';
import type { ToolAndCurationInfo } from '../types.js';

vi.mock('../invite-link.js', () => ({ partialModifiersFromDnaModifiers: () => ({}) }));
const { isAdvertisedGame } = await import('./lobby-party.js');

const ref = { toolListUrl: 'https://example.org/t.json', toolId: 'salvo', versionBranch: '1' };
const id = deriveToolCompatibilityId(ref);
const hashes = { webhappSha256: 'w', happSha256: 'h', uiSha256: 'u' };
const game = { toolInfoAndVersions: { versions: [{ hashes }] } } as ToolAndCurationInfo;

const applet = (over: { toolId?: string; sha256_webhapp?: string; sha256_happ?: string } = {}) => ({
  sha256_webhapp: 'w',
  sha256_happ: 'h',
  ...over,
  distribution_info: JSON.stringify({
    type: 'web2-tool-list',
    info: {
      ...ref,
      toolId: over.toolId ?? ref.toolId,
      toolName: 'Salvo',
      developerCollectiveId: 'x',
      toolVersion: '1.0.0',
      toolCompatibilityId: id,
    },
  }),
});

describe('isAdvertisedGame', () => {
  it('accepts the advertised game in a version of my store', () => {
    expect(isAdvertisedGame(applet(), id, game)).toBe(true);
  });

  it('refuses another game, other files, and junk', () => {
    expect(isAdvertisedGame(applet({ toolId: 'other' }), id, game)).toBe(false);
    expect(isAdvertisedGame(applet({ sha256_webhapp: 'evil' }), id, game)).toBe(false);
    expect(isAdvertisedGame(applet({ sha256_happ: 'evil' }), id, game)).toBe(false);
    expect(isAdvertisedGame({ ...applet(), distribution_info: '{' }, id, game)).toBe(false);
  });
});
