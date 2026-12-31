/** What main asks of the utility process that owns the realtime helper. */
export interface BridgeRequest {
  id: number;
  session: number;
  op: 'open' | 'connect' | 'close';
  args: Record<string, unknown>;
}

export interface BridgeReply {
  id: number;
  ok?: unknown;
  error?: string;
}
