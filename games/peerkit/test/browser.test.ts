// Runs the bundle in Chromium, where the party link is a BroadcastChannel that
// keeps to the addressee, as the hub's signals do. Needs `npm run build`.
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import fs from 'node:fs';
import { chromium, type Browser, type Page } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type * as Library from '../src/index.js';

const PAGE = `<!doctype html><title>player</title>
<script type="module">import * as lib from '/peerkit.js'; window.lib = lib;</script>`;
const bundle = new URL('../dist/peerkit.js', import.meta.url);

interface Received {
  from: string;
  bytes: number;
  first: number;
}

declare global {
  interface Window {
    lib: typeof Library;
    party: Library.PeerkitParty;
    received: Received[];
    link(me: string, claim?: string): Library.PartyLink;
  }
}

let browser: Browser;
let server: http.Server;

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const js = req.url === '/peerkit.js';
    res.setHeader('content-type', js ? 'text/javascript' : 'text/html');
    res.end(js ? fs.readFileSync(bundle) : PAGE);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
});

afterAll(async () => {
  await browser?.close();
  server?.close();
});

/** A page per player, in a party of their own. */
async function openParty(names: string[]): Promise<Page[]> {
  const context = await browser.newContext();
  return Promise.all(
    names.map(async (name) => {
      const page = await context.newPage();
      if (process.env.DEBUG) page.on('console', (m) => console.log(name, m.text()));
      await page.goto(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
      await page.waitForFunction(() => 'lib' in window);
      await page.evaluate(() => {
        window.received = [];
        window.link = (me, claim = me) => {
          const bus = new BroadcastChannel('party');
          return {
            me: claim,
            send: async (data, to) => bus.postMessage({ data, to, sender: me }),
            onMessage: (listener) => {
              const hear = ({ data: m }: MessageEvent): void => {
                if (m.sender !== me && (m.to === undefined || m.to === me)) listener(m.data);
              };
              bus.addEventListener('message', hear);
              return () => bus.removeEventListener('message', hear);
            },
          };
        };
      });
      return page;
    }),
  );
}

const join = (page: Page, me: string, claim?: string): Promise<void> =>
  page.evaluate(
    async ([me, claim]) => {
      window.party = await window.lib.PeerkitParty.join({
        link: window.link(me!, claim),
        iceServers: async () => [],
        helloIntervalMs: 500,
      });
      window.party.onMessage((from, data) =>
        window.received.push({ from, bytes: data.length, first: data[0]! }),
      );
    },
    [me, claim],
  );

const players = (page: Page): Promise<string[]> =>
  page.evaluate(() => [...window.party.players].sort());

const received = (page: Page): Promise<Received[]> => page.evaluate(() => window.received);

describe('Peerkit in a page', () => {
  it('connects three players and tells who sent what', async () => {
    const pages = await openParty(['uAda', 'uBo', 'uCy']);
    const [ada, bo, cy] = pages as [Page, Page, Page];
    await join(ada, 'uAda');
    await join(bo, 'uBo');
    await join(cy, 'uCy');
    await expect.poll(() => players(ada), { timeout: 20_000 }).toEqual(['uBo', 'uCy']);
    await expect.poll(() => players(bo), { timeout: 20_000 }).toEqual(['uAda', 'uCy']);
    await expect.poll(() => players(cy), { timeout: 20_000 }).toEqual(['uAda', 'uBo']);

    // To everyone, and more than one channel message long; then to one player.
    await ada.evaluate(() => window.party.send(new Uint8Array(200_000).fill(7)));
    await ada.evaluate(() => window.party.send(new Uint8Array([8]), ['uBo']));
    const large = { from: 'uAda', bytes: 200_000, first: 7 };
    await expect.poll(() => received(bo)).toEqual([large, { from: 'uAda', bytes: 1, first: 8 }]);
    await expect.poll(() => received(cy)).toEqual([large]);

    // A player who leaves and comes back is found again.
    await bo.evaluate(() => window.party.leave());
    await expect.poll(() => players(ada), { timeout: 10_000 }).toEqual(['uCy']);
    await join(bo, 'uBo');
    await expect.poll(() => players(ada), { timeout: 20_000 }).toEqual(['uBo', 'uCy']);
  });

  it('keeps out a player who claims to be another one', async () => {
    const [ada, bo, mallory] = (await openParty(['uAda', 'uBo', 'uMal'])) as [Page, Page, Page];
    await join(mallory, 'uMal', 'uBo');
    await join(ada, 'uAda');
    await ada.waitForTimeout(3000);
    expect(await players(ada)).toEqual([]);
    expect(await players(mallory)).toEqual([]);
    await join(bo, 'uBo');
    await expect.poll(() => players(ada), { timeout: 20_000 }).toEqual(['uBo']);
    await bo.evaluate(() => window.party.send(new Uint8Array([1])));
    await expect.poll(() => received(ada)).toEqual([{ from: 'uBo', bytes: 1, first: 1 }]);
    expect(await received(mallory)).toEqual([]);
  });
});
