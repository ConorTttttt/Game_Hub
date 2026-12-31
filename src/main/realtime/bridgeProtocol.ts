/** What main asks of the utility process that owns the realtime helper. */
export interface BridgeRequest {
  id: number;
  session: number;
  op: 'open' | 'connect' | 'close' | 'publish' | 'admit' | 'evict' | 'watch';
  args: Record<string, unknown>;
}

/** The operations that make a session. Each brings the port of its owner. */
export const OPENING_OPS: ReadonlyArray<BridgeRequest['op']> = ['open', 'publish', 'watch'];

export interface BridgeReply {
  id: number;
  ok?: unknown;
  error?: string;
}
