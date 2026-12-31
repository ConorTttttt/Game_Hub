import { encodeHashToBase64, type AdminWebsocket, type AppInfo } from '@holochain/client';
import { describe, expect, it, vi } from 'vitest';
import { installClan, newClanSeed, uninstallClan } from './clan';

const member = encodeHashToBase64(new Uint8Array(39).fill(2));
const leader = encodeHashToBase64(new Uint8Array(39).fill(3));

function admin(installed: string[]) {
  return {
    listApps: vi.fn(async () => installed.map((id) => ({ installed_app_id: id }) as AppInfo)),
    generateAgentPubKey: vi.fn(),
    installApp: vi.fn(async () => ({}) as AppInfo),
    enableApp: vi.fn(async () => ({})),
    uninstallApp: vi.fn(async () => undefined),
  } as unknown as AdminWebsocket;
}

describe('a clan', () => {
  it('is installed in its own network with the admission as proof', async () => {
    const a = admin([]);
    const admission = Buffer.from([1, 2, 3]).toString('base64');
    const appId = await installClan(a, '/clan.happ', {
      networkSeed: 'seed',
      leader,
      member,
      admission,
    });
    expect(appId).toBe(`clan#${member}`);
    expect(a.installApp).toHaveBeenCalledWith(
      expect.objectContaining({
        network_seed: 'seed',
        roles_settings: {
          clan: {
            type: 'provisioned',
            value: {
              modifiers: { properties: { leader } },
              membrane_proof: Buffer.from([1, 2, 3]),
            },
          },
        },
      }),
    );
    expect(a.enableApp).toHaveBeenCalledWith({ installed_app_id: appId });
  });

  it('gets a seed that nobody can guess', () => {
    expect(newClanSeed()).toMatch(/^[\w-]{43}$/);
    expect(newClanSeed()).not.toBe(newClanSeed());
  });

  it('never removes an app that is not a clan', async () => {
    const a = admin(['group#x', `clan#${member}`]);
    await expect(uninstallClan(a, 'group#x')).rejects.toThrow();
    await uninstallClan(a, `clan#${member}`);
    await uninstallClan(a, 'clan#gone');
    expect(a.uninstallApp).toHaveBeenCalledOnce();
  });
});
