import { afterEach, describe, expect, it, vi } from 'vitest';
import { WeaveClient } from './api';
import type { MatchResult, ScreenSelection } from './types';

function fakeWindow(weaveApi: Record<string, unknown>) {
  vi.stubGlobal('window', {
    __WEAVE_RENDER_INFO__: { type: 'applet-view' },
    __WEAVE_API__: weaveApi,
    dispatchEvent: () => true,
  });
}

describe('WeaveClient optional host features', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('has no userSelectScreenArea when the host does not offer it', async () => {
    fakeWindow({});
    const client = await WeaveClient.connect();
    expect(client.userSelectScreenArea).toBeUndefined();
  });

  it('forwards userSelectScreenArea to the host when offered', async () => {
    const selection: ScreenSelection = {
      sourceId: 'screen:1:0',
      area: { x: 0.25, y: 0.25, width: 0.5, height: 0.5 },
    };
    const hostSelect = vi.fn(async () => selection);
    fakeWindow({ userSelectScreenArea: hostSelect });
    const client = await WeaveClient.connect();
    await expect(client.userSelectScreenArea!()).resolves.toEqual(selection);
    expect(hostSelect).toHaveBeenCalledOnce();
  });

  it('reports matches only to a host that takes them', async () => {
    fakeWindow({});
    expect((await WeaveClient.connect()).reportMatch).toBeUndefined();
    const hostReport = vi.fn(async (_result: MatchResult) => {});
    fakeWindow({ reportMatch: hostReport });
    const result = { matchId: 'm', players: [{ agent: new Uint8Array(39), place: 1 }] };
    await (
      await WeaveClient.connect()
    ).reportMatch!(result);
    expect(hostReport).toHaveBeenCalledWith(result);
  });

  it('asks for an arranged match only a host that arranges them', async () => {
    fakeWindow({});
    expect((await WeaveClient.connect()).quickMatch).toBeUndefined();
    const match = { round: 2, first: true, opponent: new Uint8Array(39) };
    const hostQuickMatch = vi.fn(async (_finished: number) => match);
    fakeWindow({ quickMatch: hostQuickMatch });
    await expect((await WeaveClient.connect()).quickMatch!(1)).resolves.toEqual(match);
    expect(hostQuickMatch).toHaveBeenCalledWith(1);
  });

  it('asks for the match of the public list only a host that has one', async () => {
    fakeWindow({});
    expect((await WeaveClient.connect()).openMatch).toBeUndefined();
    const match = {
      id: 'a',
      mode: 'teams',
      version: '1',
      players: [],
      names: [],
      seat: 0,
      roster: '{}',
    };
    fakeWindow({ openMatch: vi.fn(async () => match) });
    await expect((await WeaveClient.connect()).openMatch!()).resolves.toEqual(match);
  });

  it('signs results only with a host that keeps them', async () => {
    fakeWindow({});
    expect((await WeaveClient.connect()).signedResults).toBeUndefined();
    const key = new Uint8Array(39);
    fakeWindow({ signedResults: { key: async () => key } });
    await expect((await WeaveClient.connect()).signedResults!.key()).resolves.toBe(key);
  });

  it('has no setShownApplets when the host does not offer it', async () => {
    fakeWindow({});
    const client = await WeaveClient.connect();
    expect(client.setShownApplets).toBeUndefined();
  });

  it('forwards setShownApplets to the host when offered', async () => {
    const hostSet = vi.fn(async (_hashes: Uint8Array[] | undefined) => {});
    fakeWindow({ setShownApplets: hostSet });
    const client = await WeaveClient.connect();
    const shown = [new Uint8Array(39)];
    await client.setShownApplets!(shown);
    await client.setShownApplets!(undefined);
    expect(hostSet.mock.calls).toEqual([[shown], [undefined]]);
  });
});
