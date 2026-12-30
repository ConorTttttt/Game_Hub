export const SERVICE_PORT_TIMEOUT_MS = 5_000;

/**
 * Pairs the ports that main sends into this window with the service calls
 * they belong to. A port can arrive before or after the call's own reply.
 */
export class ServicePortReceiver {
  private readonly arrived = new Map<string, MessagePort>();
  private readonly waiting = new Map<string, (port: MessagePort) => void>();
  private readonly expected = new Set<string>();

  constructor(private readonly self: Window) {}

  /** Call before the service call, so that only ports someone asked for are kept. */
  expect(callId: string): void {
    this.expected.add(callId);
  }

  /** The call failed: a port that still arrives for it is closed. */
  cancel(callId: string): void {
    this.expected.delete(callId);
    this.arrived.get(callId)?.close();
    this.arrived.delete(callId);
  }

  take(callId: string, timeoutMs = SERVICE_PORT_TIMEOUT_MS): Promise<MessagePort> {
    const port = this.arrived.get(callId);
    if (port) {
      this.arrived.delete(callId);
      return Promise.resolve(port);
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiting.delete(callId);
        this.cancel(callId);
        reject(new Error(`No port arrived for service call ${callId}`));
      }, timeoutMs);
      this.waiting.set(callId, (p) => {
        clearTimeout(timer);
        this.waiting.delete(callId);
        resolve(p);
      });
    });
  }

  handleMessage(event: MessageEvent): void {
    // The preload posts from this window. An iframe must not be able to pass
    // off a port of its own.
    if (event.source !== this.self) return;
    const data = event.data as { type?: unknown; callId?: unknown } | null;
    if (data?.type !== 'service-port' || typeof data.callId !== 'string') return;
    const port = event.ports[0];
    if (!port) return;
    if (!this.expected.delete(data.callId)) return port.close();
    const waiter = this.waiting.get(data.callId);
    if (waiter) waiter(port);
    else this.arrived.set(data.callId, port);
  }
}
