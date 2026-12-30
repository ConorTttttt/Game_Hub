// The smallest game that needs a direct connection. It finds the other player
// through the example DNA: each player writes a signed offer there as a post,
// which gossip delivers. The test drives it through `window.game`.

import { AppletServices, WeaveClient, type RealtimeSession } from '@theweave/api';
import type { AppClient, Record as HcRecord } from '@holochain/client';
import { decode } from '@msgpack/msgpack';
import { getCellId } from '@theweave/utils';

import { playMatch, type MatchResult } from './match';

const POLL_MS = 500;

interface Post {
  title: string;
  content: string;
}

class Game {
  private session?: RealtimeSession;
  private frames = 0;

  constructor(
    private readonly weave: WeaveClient,
    private readonly client: AppClient,
  ) {
    const count = (): void => {
      this.frames++;
      requestAnimationFrame(count);
    };
    count();
  }

  /** Animation frames drawn so far; it stops when the page is not rendered. */
  frameCount(): number {
    return this.frames;
  }

  /** Opens a session, swaps offers over Holochain and connects. Returns the other player. */
  async join(match: string, relayOnly = false): Promise<string> {
    if (!this.weave.realtime) throw new Error('This hub has no realtime service');
    const session = await this.weave.realtime.open({ match, relayOnly });
    this.session = session;
    await this.zome('create_post', { title: match, content: session.offer });
    for (;;) {
      const posts = ((await this.zome('get_all_posts', null)) as HcRecord[]).map(readPost);
      const theirs = posts.find((p) => p?.title === match && p.content !== session.offer);
      if (theirs) return (await session.connect(theirs.content)).agent;
      await new Promise((r) => setTimeout(r, POLL_MS));
    }
  }

  /** The error of the hub when it refuses an offer. */
  async tryOffer(offer: string): Promise<string> {
    return this.session!.connect(offer).then(
      () => 'accepted',
      (e: unknown) => String(e),
    );
  }

  async play(seconds: number, where: 'page' | 'worker'): Promise<MatchResult> {
    if (where === 'worker') {
      const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
      const done = new Promise<MatchResult>((resolve, reject) => {
        worker.onmessage = (e: MessageEvent<MatchResult>) => resolve(e.data);
        worker.onerror = (e) => reject(new Error(e.message));
      });
      const port = this.session!.takePort();
      worker.postMessage({ port, seconds }, [port]);
      return done;
    }
    const channel = this.session!.channel();
    if (channel.state !== 'connected') {
      await new Promise<void>((resolve) => {
        channel.on('state', (state) => state === 'connected' && resolve());
      });
    }
    return playMatch(channel, seconds);
  }

  async leave(): Promise<void> {
    await this.session?.close();
    this.session = undefined;
  }

  /** Opens this game a second time, in a window of its own. */
  async openWindow(): Promise<void> {
    const post = (await this.zome('create_post', { title: 'window', content: '' })) as HcRecord;
    const cell = getCellId((await this.client.appInfo())!.cell_info.forum[0])!;
    await this.weave.openAsset({ hrl: [cell[0], post.signed_action.hashed.hash] }, 'window');
  }

  private zome(fn_name: string, payload: unknown): Promise<unknown> {
    return this.client.callZome({ role_name: 'forum', zome_name: 'posts', fn_name, payload });
  }
}

function readPost(record: HcRecord): Post | undefined {
  const entry = (record.entry as { Present?: { entry: Uint8Array } }).Present?.entry;
  return entry && (decode(entry) as Post);
}

/** Notes the outcome of an action that needs a click, for the test to read. */
function probe(button: string, run: (view: HTMLElement) => Promise<unknown>, on: () => boolean) {
  const element = document.getElementById(button)!;
  element.addEventListener('click', async () => {
    element.dataset.result = '';
    try {
      await run(document.getElementById('view')!);
      element.dataset.result = on() ? 'works' : 'no effect';
    } catch (e) {
      element.dataset.result = `refused: ${String(e)}`;
    }
  });
}

declare global {
  interface Window {
    game: Game;
  }
}

async function start(): Promise<void> {
  const services = new AppletServices();
  services.getAssetInfo = async () => ({ name: 'Realtime test game', icon_src: '' });
  const weave = await WeaveClient.connect(services);
  if (weave.renderInfo.type !== 'applet-view') throw new Error('Unexpected view');
  probe(
    'lock',
    (view) => view.requestPointerLock() as unknown as Promise<void>,
    () => document.pointerLockElement !== null,
  );
  probe(
    'fullscreen',
    (view) => view.requestFullscreen(),
    () => document.fullscreenElement !== null,
  );
  window.game = new Game(weave, weave.renderInfo.appletClient);
  document.getElementById('status')!.textContent = 'ready';
}

start().catch((e) => {
  document.getElementById('status')!.textContent = String(e);
});
