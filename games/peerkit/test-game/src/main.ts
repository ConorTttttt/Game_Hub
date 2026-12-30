// The smallest game that uses Peerkit: players draw on one board. It shows what
// a game has to do to join, and the end-to-end test drives it through `window.game`.

import { AppletServices, WeaveClient } from '../../../../libs/api/dist/index.js';
import { joinParty, toPubKey, type PeerkitParty, type PlayerId } from '@game-hub/peerkit';
import { decodeMessage, encodeMessage, type Message } from './protocol.js';

const WIDTH = 1200;
const HEIGHT = 700;

class Game {
  private readonly pen: CanvasRenderingContext2D;
  private readonly pings = new Map<number, () => void>();
  /** Lines that the other players drew. */
  linesReceived = 0;

  constructor(
    readonly party: PeerkitParty,
    private readonly nameOf: (player: PlayerId) => Promise<string>,
  ) {
    const board = document.querySelector('canvas')!;
    board.width = WIDTH;
    board.height = HEIGHT;
    this.pen = board.getContext('2d')!;
    this.pen.lineWidth = 5;
    this.pen.lineCap = 'round';
    this.drawWithPointer(board);
    document.getElementById('clear')!.addEventListener('click', () => {
      this.clear();
      void this.send({ type: 'clear' });
    });
    party.onPlayers((players) => void this.showPlayers(players));
    party.onMessage((from, data) => this.receive(from, data));
  }

  /** Draws here and at the other players. Coordinates run from 0 to 1. */
  draw(x0: number, y0: number, x1: number, y1: number): Promise<void> {
    this.line(x0, y0, x1, y1, '#22252b');
    return this.send({ type: 'line', x0, y0, x1, y1 });
  }

  /** Round trips in milliseconds, `perSecond` of them a second. */
  async measure(player: PlayerId, count: number, perSecond: number): Promise<number[]> {
    const trips: Promise<number>[] = [];
    for (let id = 0; id < count; id++) {
      const start = performance.now();
      const back = new Promise<void>((resolve) => this.pings.set(id, resolve));
      trips.push(back.then(() => performance.now() - start));
      void this.party.send(encodeMessage({ type: 'ping', id }), [player]);
      await new Promise((resolve) => setTimeout(resolve, 1000 / perSecond));
    }
    return Promise.all(trips);
  }

  private receive(from: PlayerId, data: Uint8Array): void {
    const message = decodeMessage(data);
    switch (message?.type) {
      case 'line':
        this.linesReceived++;
        return this.line(message.x0, message.y0, message.x1, message.y1, '#c2410c');
      case 'clear':
        return this.clear();
      case 'ping':
        void this.party.send(encodeMessage({ type: 'pong', id: message.id }), [from]);
        return;
      case 'pong':
        this.pings.get(message.id)?.();
        this.pings.delete(message.id);
    }
  }

  private send(message: Message): Promise<void> {
    return this.party.send(encodeMessage(message));
  }

  private line(x0: number, y0: number, x1: number, y1: number, color: string): void {
    this.pen.strokeStyle = color;
    this.pen.beginPath();
    this.pen.moveTo(x0 * WIDTH, y0 * HEIGHT);
    this.pen.lineTo(x1 * WIDTH, y1 * HEIGHT);
    this.pen.stroke();
  }

  private clear(): void {
    this.pen.clearRect(0, 0, WIDTH, HEIGHT);
  }

  private drawWithPointer(board: HTMLCanvasElement): void {
    let last: [number, number] | undefined;
    const at = (e: PointerEvent): [number, number] => {
      const box = board.getBoundingClientRect();
      return [(e.clientX - box.left) / box.width, (e.clientY - box.top) / box.height];
    };
    board.addEventListener('pointerdown', (e) => {
      board.setPointerCapture(e.pointerId);
      last = at(e);
    });
    board.addEventListener('pointermove', (e) => {
      if (!last) return;
      const next = at(e);
      void this.draw(...last, ...next);
      last = next;
    });
    board.addEventListener('pointerup', () => (last = undefined));
  }

  private async showPlayers(players: PlayerId[]): Promise<void> {
    const names = await Promise.all(players.map(this.nameOf));
    document.getElementById('players')!.textContent = names.length
      ? `Connected over Peerkit: ${names.join(', ')}`
      : 'Waiting for another player to open the game';
  }
}

declare global {
  interface Window {
    game: Game;
  }
}

async function start(): Promise<void> {
  const services = new AppletServices();
  services.getAssetInfo = async () => ({ name: 'Peerkit test game', icon_src: '' });
  const weave = await WeaveClient.connect(services);
  if (weave.renderInfo.type !== 'applet-view') throw new Error('Unexpected view');
  const { profilesClient } = weave.renderInfo;
  const party = await joinParty(weave, profilesClient.client.myPubKey);
  addEventListener('pagehide', () => void party.leave());
  window.game = new Game(party, async (player) => {
    const profile = await profilesClient.getAgentProfile(toPubKey(player));
    return profile?.entry.nickname ?? 'a player';
  });
}

start().catch((e) => {
  document.getElementById('players')!.textContent = String(e);
});
