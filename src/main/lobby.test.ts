import type { AdminWebsocket, AppInfo } from '@holochain/client';
import { describe, expect, it, vi } from 'vitest';
import { joinLobby, leaveLobby, LOBBY_APP_ID } from './lobby';

const partyKey = new Uint8Array(39).fill(1);
const freshKey = new Uint8Array(39).fill(2);

function admin(installed: string[]) {
  return {
    listApps: vi.fn(async () =>
      installed.map((id) => ({ installed_app_id: id, agent_pub_key: partyKey }) as AppInfo),
    ),
    generateAgentPubKey: vi.fn(async () => freshKey),
    installApp: vi.fn(async () => ({}) as AppInfo),
    enableApp: vi.fn(async () => ({})),
    disableApp: vi.fn(async () => undefined),
  } as unknown as Pick<
    AdminWebsocket,
    'listApps' | 'generateAgentPubKey' | 'installApp' | 'enableApp' | 'disableApp'
  >;
}

describe('the lobby', () => {
  it('is installed with a key that no party uses', async () => {
    const a = admin(['group#x']);
    await joinLobby(a, '/lobby.happ');
    expect(a.installApp).toHaveBeenCalledWith(expect.objectContaining({ agent_key: freshKey }));
    expect(a.enableApp).toHaveBeenCalledWith({ installed_app_id: LOBBY_APP_ID });
  });

  it('is only started when it is installed already', async () => {
    const a = admin([LOBBY_APP_ID]);
    await joinLobby(a, '/lobby.happ');
    expect(a.installApp).not.toHaveBeenCalled();
    expect(a.enableApp).toHaveBeenCalledOnce();
  });

  it('stops on leaving, and leaving without ever joining does nothing', async () => {
    const joined = admin([LOBBY_APP_ID]);
    await leaveLobby(joined);
    expect(joined.disableApp).toHaveBeenCalledWith({ installed_app_id: LOBBY_APP_ID });
    const never = admin([]);
    await leaveLobby(never);
    expect(never.disableApp).not.toHaveBeenCalled();
  });
});
