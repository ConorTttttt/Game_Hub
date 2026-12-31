import { existsSync } from 'node:fs';
import path from 'node:path';

import {
  decodeHashFromBase64,
  encodeHashToBase64,
  type AdminWebsocket,
  type AgentPubKeyB64,
  type DnaHashB64,
} from '@holochain/client';
import type { WeRustHandler } from '@lightningrodlabs/we-rust-utils';
import { MessageChannelMain, utilityProcess, webContents, type MessagePortMain } from 'electron';
import { appIdFromAppletId, getCellId } from '@theweave/utils';

import type { ServiceRegistry } from '../services/registry';
import { createBridgeClient } from './bridgeClient';
import type { HelperAddress } from './helperProcess';
import { agentInfosInclude } from './players';
import { createRealtimeServiceHost, type GameIdentity } from './serviceHost';

export interface RealtimeOptions {
  /** `realtime-helper`, bundled or built from services/realtime-helper. */
  binary: string;
  rustHandler(): WeRustHandler | undefined;
  adminWebsocket(): AdminWebsocket;
  relayUrls(): string[];
  hideAddress(): boolean;
  /** Accept offers with loopback addresses: two hubs on one development machine. */
  allowLoopback: boolean;
}

const BINARY_ENV = 'MOSS_REALTIME_HELPER';

/** The helper this install has, or undefined: the service is then not offered. */
export function findRealtimeHelper(binariesDir: string, repoRoot: string): string | undefined {
  const name = process.platform === 'win32' ? 'realtime-helper.exe' : 'realtime-helper';
  return [
    process.env[BINARY_ENV],
    path.join(binariesDir, name),
    path.join(repoRoot, 'services/realtime-helper/target/release', name),
  ].find((p): p is string => !!p && existsSync(p));
}

/** Registers the `realtime` host. The helper starts when a game first connects. */
export function wireUpRealtime(services: ServiceRegistry, opts: RealtimeOptions): void {
  const bridge = createBridgeClient(() =>
    utilityProcess.fork(path.join(__dirname, 'realtimeBridge.js'), [opts.binary], {
      serviceName: 'Realtime bridge',
      stdio: 'inherit',
    }),
  );
  /** The game's end of each new session, until its window takes it. */
  const waiting = new Map<number, MessagePortMain>();

  services.register(
    createRealtimeServiceHost({
      identityOf: (appletId) => identityOf(appletId, opts),
      isPlayerOf: async (dna, agent) =>
        agentInfosInclude(
          await opts.adminWebsocket().agentInfo({ dna_hashes: [decodeHashFromBase64(dna)] }),
          agent,
        ),
      relayUrls: opts.relayUrls,
      hideAddress: opts.hideAddress,
      allowLoopback: opts.allowLoopback,
      open: async (session, args) => {
        const { port1, port2 } = new MessageChannelMain();
        waiting.set(session, port2);
        return (await bridge.request({ session, op: 'open', args }, port1)) as HelperAddress;
      },
      deliverPort: (session, senderId, callId) => {
        const port = waiting.get(session);
        waiting.delete(session);
        const target = webContents.fromId(senderId);
        if (!port || !target || target.isDestroyed()) throw new Error('The window is gone');
        target.postMessage('service-port', { callId }, [port]);
      },
      connect: async (session, args) => {
        await bridge.request({ session, op: 'connect', args });
      },
      close: async (session, reason) => {
        waiting.get(session)?.close();
        waiting.delete(session);
        await bridge.request({ session, op: 'close', args: { reason } });
      },
      now: () => Date.now(),
    }),
  );
}

/**
 * The game's first provisioned cell: its DNA names the game's network, and
 * its agent key is the player. Only a key of the game's own app ever signs.
 */
async function identityOf(appletId: string, opts: RealtimeOptions): Promise<GameIdentity> {
  const appId = appIdFromAppletId(appletId);
  const app = (await opts.adminWebsocket().listApps({})).find((a) => a.installed_app_id === appId);
  const cell =
    app &&
    Object.values(app.cell_info)
      .flat()
      .map(getCellId)
      .find((c) => !!c);
  if (!cell) throw new Error('The game has no Holochain cell to identify its player');
  const [dna, agent]: [DnaHashB64, AgentPubKeyB64] = [
    encodeHashToBase64(cell[0]),
    encodeHashToBase64(cell[1]),
  ];
  return {
    dna,
    agent,
    sign: async (digest) => {
      const handler = opts.rustHandler();
      if (!handler) throw new Error('Rust handler is not ready');
      return new Uint8Array(await handler.signZomeCall(Array.from(digest), Array.from(cell[1])));
    },
  };
}
