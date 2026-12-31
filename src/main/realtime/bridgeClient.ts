import type { MessagePortMain, UtilityProcess } from 'electron';

import type { BridgeReply, BridgeRequest } from './bridgeProtocol';

export interface BridgeClient {
  request(req: Omit<BridgeRequest, 'id'>, port?: MessagePortMain): Promise<unknown>;
}

/**
 * Main's end of the utility process. The process starts with the first
 * request, so a hub that runs no networked game pays nothing for it.
 */
export function createBridgeClient(fork: () => UtilityProcess): BridgeClient {
  let child: UtilityProcess | undefined;
  let nextId = 1;
  const pending = new Map<number, { resolve(v: unknown): void; reject(e: Error): void }>();

  const start = (): UtilityProcess => {
    const started = fork();
    started.on('message', (reply: BridgeReply) => {
      const waiter = pending.get(reply.id);
      pending.delete(reply.id);
      if (reply.error !== undefined) waiter?.reject(new Error(reply.error));
      else waiter?.resolve(reply.ok);
    });
    started.once('exit', (code) => {
      child = undefined;
      for (const p of pending.values()) p.reject(new Error(`The network process exited (${code})`));
      pending.clear();
    });
    return started;
  };

  return {
    request: (req, port) =>
      new Promise((resolve, reject) => {
        child ??= start();
        const id = nextId++;
        pending.set(id, { resolve, reject });
        child.postMessage({ ...req, id }, port ? [port] : []);
      }),
  };
}
