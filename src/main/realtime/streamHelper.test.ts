import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { FRAME_KIND } from './frames';
import { HelperProcess, type HelperAddress } from './helperProcess';

const binary =
  process.env.REALTIME_HELPER_BINARY ??
  resolve(__dirname, '../../../services/realtime-helper/target/release/realtime-helper');

const GROUP = 30;
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

async function until(check: () => boolean, ms = 10_000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out');
    await wait(10);
  }
}

/** One hub's helper, with one session. */
class Hub {
  readonly packets: Array<{ key: boolean; n: number; bytes: number }> = [];
  readonly events: Array<Record<string, unknown>> = [];
  address!: HelperAddress;
  readonly helper = new HelperProcess(binary, {
    onData: (_s, _kind, body) => {
      const b = Buffer.from(body);
      this.packets.push({ key: (b[0] & 1) === 1, n: b.readUInt32LE(1), bytes: b.length });
    },
    onEvent: (_s, e) => this.events.push(e),
    onExit: () => undefined,
    onLog: () => undefined,
  });

  constructor(readonly agent: string) {}

  request(op: string, args: Record<string, unknown> = {}): Promise<unknown> {
    return this.helper.request(1, op, args);
  }

  async open(op: 'publish' | 'watch', relayUrl?: string): Promise<this> {
    this.address = (await this.request(op, {
      agent: this.agent,
      scope: 'stream1',
      relayUrl,
      relayOnly: !!relayUrl,
    })) as HelperAddress;
    return this;
  }

  watch(streamer: Hub): Promise<unknown> {
    return this.request('connect', {
      peer: { agent: streamer.agent, endpoint: streamer.address },
    });
  }

  get closed(): boolean {
    return this.events.some((e) => e.event === 'state' && e.state === 'closed');
  }
}

// Building the helper takes minutes, so these run only where it has been built.
describe.skipIf(!existsSync(binary))('livestream helper', () => {
  const hubs: Hub[] = [];
  let timer: ReturnType<typeof setInterval> | undefined;
  const hub = (agent: string): Hub => {
    const h = new Hub(agent);
    hubs.push(h);
    return h;
  };
  /** 100 pictures a second; key frames do not fit one packet or one 64 KiB frame. */
  const stream = async (relayUrl?: string): Promise<Hub> => {
    const streamer = await hub('uhCAkS').open('publish', relayUrl);
    let n = 0;
    timer = setInterval(() => {
      const key = n % GROUP === 0;
      const packet = Buffer.alloc(key ? 150_000 : 8000);
      packet[0] = key ? 1 : 0;
      packet.writeUInt32LE(n++, 1);
      streamer.helper.send(1, FRAME_KIND.video, packet);
    }, 10);
    return streamer;
  };
  const admitted = async (streamer: Hub, agent: string, relayUrl?: string): Promise<Hub> => {
    const viewer = await hub(agent).open('watch', relayUrl);
    await streamer.request('admit', { agent, key: viewer.address.id });
    await viewer.watch(streamer);
    return viewer;
  };
  afterEach(() => {
    clearInterval(timer);
    hubs.splice(0).forEach((h) => h.helper.stop());
  });

  it('gives three viewers the whole video from a key frame, and has no room for a fourth', async () => {
    const streamer = await stream();
    await wait(450);
    const viewers = await Promise.all(
      ['uhCAk1', 'uhCAk2', 'uhCAk3'].map((a) => admitted(streamer, a)),
    );
    await until(() => viewers.every((v) => v.packets.length > 200));
    for (const { packets } of viewers) {
      expect(packets[0]).toEqual({ key: true, n: packets[0].n, bytes: 150_000 });
      expect(packets.map((p) => p.n)).toEqual(packets.map((_, i) => packets[0].n + i));
    }
    await until(() => (streamer.events.at(-1)?.viewers as unknown[])?.length === 3);
    await expect(
      streamer.request('admit', { agent: 'uhCAk4', key: '1'.repeat(64) }),
    ).rejects.toThrow(/3 viewers already/);
  }, 30_000);

  it('serves nobody who was not admitted', async () => {
    const streamer = await stream();
    const stranger = await hub('uhCAkX').open('watch');
    await stranger.watch(streamer);
    await until(() => stranger.closed);
    expect(stranger.packets).toEqual([]);
  }, 30_000);

  it('cuts a viewer off, and frees the place of one who leaves', async () => {
    const streamer = await stream();
    const [a, b] = [await admitted(streamer, 'uhCAk1'), await admitted(streamer, 'uhCAk2')];
    await until(() => a.packets.length > 0 && b.packets.length > 0);
    await streamer.request('evict', { agent: 'uhCAk1' });
    await until(() => a.closed);
    await b.request('close');
    await until(() => (streamer.events.at(-1)?.viewers as unknown[])?.length === 0);
    for (const agent of ['uhCAk3', 'uhCAk4', 'uhCAk5']) {
      const viewer = await admitted(streamer, agent);
      await until(() => viewer.packets.length > 0);
    }
  }, 30_000);

  it('tells the viewers when the stream ends', async () => {
    const streamer = await stream();
    const viewer = await admitted(streamer, 'uhCAk1');
    await until(() => viewer.packets.length > 0);
    clearInterval(timer);
    await streamer.request('close');
    await until(() => viewer.closed);
  }, 30_000);

  const relayUrl = process.env.REALTIME_TEST_RELAY;
  it.skipIf(!relayUrl)(
    'reaches a viewer through the relay alone',
    async () => {
      const streamer = await stream(relayUrl);
      const viewer = await admitted(streamer, 'uhCAk1', relayUrl);
      const start = Date.now();
      await until(() => viewer.packets.length > 200, 40_000);
      const bytes = viewer.packets.reduce((sum, p) => sum + p.bytes, 0);
      console.log(`relay: ${Math.round((bytes * 8) / (Date.now() - start) / 1000)} Mbit/s`);
      await until(() => JSON.stringify(streamer.events.at(-1)).includes('"path":"relay"'));
    },
    60_000,
  );
});
