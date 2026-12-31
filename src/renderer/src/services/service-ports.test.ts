import { describe, expect, it, vi } from 'vitest';

import { ServicePortReceiver } from './service-ports';

const self = {} as Window;
const port = () => ({ close: vi.fn() }) as unknown as MessagePort;
const delivery = (callId: string, p: MessagePort, source: unknown = self) =>
  ({ source, data: { type: 'service-port', callId }, ports: [p] }) as unknown as MessageEvent;

describe('ServicePortReceiver', () => {
  it('hands over a port that arrives before or after the reply', async () => {
    const r = new ServicePortReceiver(self);
    const [early, late] = [port(), port()];
    r.expect('a');
    r.handleMessage(delivery('a', early));
    await expect(r.take('a')).resolves.toBe(early);
    r.expect('b');
    const taken = r.take('b');
    r.handleMessage(delivery('b', late));
    await expect(taken).resolves.toBe(late);
  });

  it('ignores a delivery that an iframe posts', async () => {
    const r = new ServicePortReceiver(self);
    r.expect('a');
    r.handleMessage(delivery('a', port(), {}));
    await expect(r.take('a', 5)).rejects.toThrow(/No port/);
  });

  it('closes a port that nobody waits for', () => {
    const r = new ServicePortReceiver(self);
    const [unasked, late] = [port(), port()];
    r.handleMessage(delivery('x', unasked));
    expect(unasked.close).toHaveBeenCalled();
    r.expect('y');
    r.cancel('y');
    r.handleMessage(delivery('y', late));
    expect(late.close).toHaveBeenCalled();
  });
});
