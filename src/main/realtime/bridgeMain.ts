// Runs in an Electron utility process. It owns the helper and hands game
// packets between the helper and each game's MessagePort. The main process
// takes no part in the data path, so work that blocks it delays no packet.

import type { MessagePortMain } from 'electron';

import type { FrameKind } from './frames';
import { HelperProcess } from './helperProcess';
import { OPENING_OPS, type BridgeReply, type BridgeRequest } from './bridgeProtocol';
import { checkGamePacket, checkVideoPacket, PacketBudget, VIDEO_BUDGET } from './packetPolicy';

const binary = process.argv[2];
const ports = new Map<number, MessagePortMain>();
let helper: HelperProcess | undefined;

function runningHelper(): HelperProcess {
  if (helper?.alive) return helper;
  helper = new HelperProcess(binary, {
    // `new Uint8Array` copies the bytes out of the shared read buffer.
    onData: (session, kind, body) => ports.get(session)?.postMessage([kind, new Uint8Array(body)]),
    onEvent: (session, event) => ports.get(session)?.postMessage(event),
    onLog: (line) => console.error(`[realtime-helper] ${line}`),
    onExit: (reason) => {
      for (const port of ports.values()) {
        port.postMessage({
          event: 'state',
          state: 'closed',
          reason: `The network helper ${reason}`,
        });
        port.close();
      }
      ports.clear();
    },
  });
  return helper;
}

function attachPort(session: number, port: MessagePortMain, op: BridgeRequest['op']): void {
  ports.set(session, port);
  const streaming = op === 'publish';
  const check = streaming ? checkVideoPacket : checkGamePacket;
  const budget = new PacketBudget(() => performance.now(), streaming ? VIDEO_BUDGET : undefined);
  port.on('message', ({ data }) => {
    const packet = check(data);
    if (typeof packet === 'string') return port.postMessage({ event: 'error', message: packet });
    if (!budget.take(packet.body.byteLength)) {
      return port.postMessage({ event: 'error', message: 'Too much data; the packet was dropped' });
    }
    helper?.send(session, packet.kind as FrameKind, packet.body);
  });
  port.on('close', () => closeSession(session));
  port.start();
}

function closeSession(session: number): void {
  if (!ports.delete(session)) return;
  helper?.request(session, 'close').catch(() => undefined);
}

process.parentPort.on('message', async (e) => {
  const request = e.data as BridgeRequest;
  const reply = (r: BridgeReply): void => process.parentPort.postMessage(r);
  try {
    if (request.op === 'close') {
      const port = ports.get(request.session);
      port?.postMessage({ event: 'state', state: 'closed', reason: request.args.reason });
      closeSession(request.session);
      port?.close();
      return reply({ id: request.id });
    }
    const ok = await runningHelper().request(request.session, request.op, request.args);
    if (OPENING_OPS.includes(request.op)) attachPort(request.session, e.ports[0], request.op);
    reply({ id: request.id, ok });
  } catch (error) {
    reply({ id: request.id, error: error instanceof Error ? error.message : String(error) });
  }
});
