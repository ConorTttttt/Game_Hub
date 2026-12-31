import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { FRAME_KIND, type FrameKind } from './frames';
import { HelperProcess, type HelperAddress } from './helperProcess';

const binary =
  process.env.REALTIME_HELPER_BINARY ??
  resolve(__dirname, '../../../services/realtime-helper/target/release/realtime-helper');

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

async function until(check: () => boolean, ms = 15_000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out');
    await wait(10);
  }
}

class Player {
  readonly got: Array<{ kind: FrameKind; body: Buffer }> = [];
  readonly events: Array<Record<string, unknown>> = [];
  readonly log: string[] = [];
  address!: HelperAddress;
  readonly helper = new HelperProcess(binary, {
    onData: (_s, kind, body) => this.got.push({ kind, body: Buffer.from(body) }),
    onEvent: (_s, e) => this.events.push(e),
    onExit: () => undefined,
    onLog: (l) => this.log.push(l),
  });

  constructor(readonly agent: string) {}

  async open(args: Record<string, unknown> = {}): Promise<void> {
    const open = { agent: this.agent, scope: 'match1', ...args };
    this.address = (await this.helper.request(1, 'open', open)) as HelperAddress;
  }

  connectTo(other: Player, endpoint = other.address): Promise<unknown> {
    return this.helper.request(1, 'connect', { peer: { agent: other.agent, endpoint } });
  }

  states(): unknown[] {
    return this.events.filter((e) => e.event === 'state').map((e) => e.state);
  }

  stats(): Record<string, unknown> | undefined {
    return this.events.filter((e) => e.event === 'stats').at(-1);
  }
}

// Building the helper takes minutes, so these run only where it has been built.
describe.skipIf(!existsSync(binary))('realtime helper', () => {
  const players: Player[] = [];
  const pair = async (args: Record<string, unknown> = {}): Promise<[Player, Player]> => {
    const [a, b] = [new Player('uhCAkA'), new Player('uhCAkB')];
    players.push(a, b);
    await Promise.all([a.open(args), b.open(args)]);
    return [a, b];
  };
  afterEach(() => players.splice(0).forEach((p) => p.helper.stop()));

  it('carries both lanes between two processes and reports the path', async () => {
    const [a, b] = await pair();
    await Promise.all([a.connectTo(b), b.connectTo(a)]);
    await until(() => a.states().includes('connected') && b.states().includes('connected'));
    await wait(200);
    for (let i = 0; i < 100; i++) {
      a.helper.send(1, FRAME_KIND.reliable, Buffer.from([i]));
      if (i < 20) b.helper.send(1, FRAME_KIND.unreliable, Buffer.alloc(900, i));
      await wait(5);
    }
    await until(() => b.got.length === 100);
    expect(b.got.map((m) => m.body[0])).toEqual([...Array(100).keys()]);
    await until(() => a.got.length >= 19);
    expect(a.got[0].kind).toBe(FRAME_KIND.unreliable);
    await until(() => a.stats() !== undefined);
    expect(a.stats()!.path).toBe('direct');
  }, 30_000);

  it('reconnects on its own after the connection breaks', async () => {
    const [a, b] = await pair();
    await Promise.all([a.connectTo(b), b.connectTo(a)]);
    await until(() => a.states().includes('connected') && b.states().includes('connected'));
    await a.helper.request(1, 'sever');
    await until(() => a.states().join().endsWith('reconnecting,connected'));
    await until(() => b.states().at(-1) === 'connected');
    const before = b.got.length;
    await until(() => {
      a.helper.send(1, FRAME_KIND.unreliable, Buffer.from('after'));
      return b.got.length > before;
    });
  }, 30_000);

  it('never connects a player whose endpoint key is not the one in the offer', async () => {
    const [a, b] = await pair();
    const [other] = await pair();
    await b.connectTo(a);
    await a.connectTo(b, { id: other.address.id, address: b.address.address });
    await wait(4000);
    expect(a.states()).not.toContain('connected');
    expect(b.states()).not.toContain('connected');
  }, 30_000);

  const relayUrl = process.env.REALTIME_TEST_RELAY;
  it.skipIf(!relayUrl)(
    'connects through the relay alone',
    async () => {
      const [a, b] = await pair({ relayUrl, relayOnly: true });
      expect(a.address.address).not.toContain('ip:');
      await Promise.all([a.connectTo(b), b.connectTo(a)]);
      await until(() => a.stats() !== undefined);
      expect(a.stats()!.path).toBe('relay');
    },
    30_000,
  );
});
