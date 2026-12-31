import { AUDIO_SOURCES_SERVICE, REALTIME_SERVICE, type ServiceCall } from '@theweave/api';
import { nanoid } from 'nanoid';

import { audioSourceGrantsClient } from '../audio-sources/singletons.js';
import { audioSourceReply, TransferableReply } from '../transferable-reply.js';
import type { ToolServiceCaller } from '../audio-sources/grants-client.js';
import { serviceBridge, servicePortReceiver } from './singletons.js';

/**
 * Handles a tool frame's `service-call` in the window that hosts the frame.
 * The caller comes from the iframe origin. An Audio Sources request goes
 * through the grants client, because its reply carries a transferred port that
 * only this window can receive.
 */
export async function handleFrameServiceCall(
  call: ServiceCall,
  caller: ToolServiceCaller,
  iframeKey: string | undefined,
): Promise<unknown | TransferableReply> {
  if (call.service === AUDIO_SOURCES_SERVICE && call.op === 'request') {
    return audioSourceReply(await audioSourceGrantsClient.request({ iframeKey, caller }));
  }
  const request = { service: call.service, op: call.op, args: call.args };
  if (call.service === REALTIME_SERVICE && call.op === 'open') {
    const { result, port } = await callForPort((callId) =>
      serviceBridge().callFromFrame(caller, iframeKey, request, callId),
    );
    return new TransferableReply(result, [port]);
  }
  return serviceBridge().callFromFrame(caller, iframeKey, request);
}

/** Runs a call that main answers with a result and a port. */
export async function callForPort(
  call: (callId: string) => Promise<unknown>,
): Promise<{ result: unknown; port: MessagePort }> {
  const callId = nanoid(12);
  servicePortReceiver.expect(callId);
  try {
    const result = await call(callId);
    return { result, port: await servicePortReceiver.take(callId) };
  } catch (e) {
    servicePortReceiver.cancel(callId);
    throw e;
  }
}
