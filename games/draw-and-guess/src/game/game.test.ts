import { describe, expect, test } from 'vitest';
import type { Op } from './drawing';
import { FakeNetwork, type FakeNetworkOptions } from './fake-network';
import { AWAY_AFTER_MS, Game, PICK_MS, REVEAL_MS } from './game';
import { decode, encode } from './messages';

const SETTINGS = { rounds: 1, drawSeconds: 60 };

/** Repeatable random numbers. */
function seeded(seed: number): () => number {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 2 ** 32;
    return seed / 2 ** 32;
  };
}

class World {
  time = 0;
  readonly random = seeded(7);
  private queue: { at: number; run: () => void }[] = [];
  readonly network: FakeNetwork;
  readonly games = new Map<string, Game>();

  constructor(names: string[], options: FakeNetworkOptions = {}) {
    this.network = new FakeNetwork((run, ms) => this.queue.push({ at: this.time + ms, run }), {
      delayMs: () => 20,
      ...options,
    });
    names.forEach((name) => this.open(name));
    this.run(500);
  }

  open(name: string): Game {
    const game = new Game(
      this.network.join({ id: name, name: name.toUpperCase() }),
      () => this.time,
      this.random,
    );
    this.games.set(name, game);
    return game;
  }

  leave(name: string): void {
    this.network.setOnline(name, false);
    this.games.delete(name);
  }

  run(ms: number): void {
    for (const end = this.time + ms; this.time < end; ) {
      this.time += 10;
      const due = this.queue.filter((m) => m.at <= this.time).sort((a, b) => a.at - b.at);
      this.queue = this.queue.filter((m) => m.at > this.time);
      due.forEach((m) => m.run());
      if (this.time % 100 === 0) for (const game of this.games.values()) game.tick();
    }
  }

  get(name: string): Game {
    return this.games.get(name)!;
  }

  /** Every player agrees on the state, apart from the time. */
  agreed() {
    const states = [...this.games.values()].map((g) => ({ ...g.match!, leftMs: 0, rev: 0 }));
    for (const state of states) expect(state).toEqual(states[0]);
    return states[0]!;
  }

  drawer(): Game {
    return this.get(this.agreed().drawer);
  }

  beginDrawing(): Game {
    const drawer = this.drawer();
    drawer.pick(drawer.choices[1]!);
    this.run(200);
    expect(this.agreed().phase).toBe('drawing');
    return drawer;
  }
}

const line = (n: number): Op => ({ k: 'start', color: 0, size: 1, at: [n, n, n + 5, n + 5] });

test('a whole match: everyone draws once, and points follow speed', () => {
  const world = new World(['ann', 'bob', 'cat']);
  world.get('ann').start(SETTINGS);
  const drew: string[] = [];
  for (let turn = 0; turn < 3; turn++) {
    world.run(200);
    const drawer = world.beginDrawing();
    drew.push(drawer.me);
    const [fast, slow] = [...world.games.values()].filter((g) => g !== drawer);
    drawer.draw(line(1));
    fast!.guess(drawer.myWord!);
    world.run(30_000);
    slow!.guess(drawer.myWord!);
    world.run(400);
    const { phase, word, players } = world.agreed();
    expect(phase).toBe('reveal');
    expect(word).toBe(drawer.myWord);
    const gained = (g: Game) => players.find((p) => p.id === g.me)!.gained;
    expect(gained(fast!)).toBe(100);
    expect(gained(slow!)).toBe(75);
    expect(gained(drawer)).toBe(88);
    world.run(REVEAL_MS);
  }
  world.run(200);
  expect(drew.sort()).toEqual(['ann', 'bob', 'cat']);
  expect(world.agreed().phase).toBe('finished');
  expect(world.agreed().players.reduce((sum, p) => sum + p.score, 0)).toBe(3 * (100 + 75 + 88));
});

test('the word never leaves the drawer before the turn is over', () => {
  const sent: string[] = [];
  const world = new World(['ann', 'bob', 'cat'], {
    loses: (_from, to, data) => {
      sent.push(`${to}: ${new TextDecoder().decode(data)}`);
      return false;
    },
  });
  world.get('ann').start(SETTINGS);
  world.run(200);
  world.beginDrawing();
  const word = world.get('ann').myWord!;
  world.get('bob').guess(word);
  world.get('cat').guess('zzz');
  world.run(2000);
  expect(world.agreed().phase).toBe('drawing');
  // Only the guess itself holds it, and that goes to the drawer.
  expect(sent.filter((m) => m.includes(`:"${word}"`)).map((m) => m.slice(0, 4))).toEqual(['ann:']);
  expect(world.get('cat').feed.some((f) => f.kind === 'right' && f.player === 'bob')).toBe(true);
  expect(world.get('bob').feed.some((f) => f.kind === 'guess' && f.text === 'zzz')).toBe(true);
});

test('the clock picks a word, shows letters and ends the turn', () => {
  const world = new World(['ann', 'bob']);
  world.get('ann').start(SETTINGS);
  world.run(PICK_MS + 500);
  expect(world.agreed().phase).toBe('drawing');
  const word = world.get('ann').myWord!;
  expect(world.agreed().mask).toBe(word.replace(/[a-z]/g, '_'));
  world.run(50_000);
  const shown = world.agreed().mask.replace(/[_ ]/g, '').length;
  expect(shown).toBe(word.replace(' ', '').length >= 7 ? 2 : word.length >= 4 ? 1 : 0);
  world.run(10_500);
  expect(world.agreed()).toMatchObject({ phase: 'reveal', word });
  expect(world.agreed().players.map((p) => p.score)).toEqual([0, 0]);
});

test('only the drawer can draw, and the drawer cannot guess', () => {
  const world = new World(['ann', 'bob']);
  world.get('ann').start(SETTINGS);
  world.run(200);
  world.beginDrawing();
  world.get('bob').draw(line(1));
  world.get('ann').guess(world.get('ann').myWord!);
  const bobsLink = world.network.join({ id: 'bob', name: 'BOB' });
  bobsLink.send(['ann'], encode({ t: 'ink', turn: 1, from: 0, ops: [line(3)] }));
  bobsLink.send(['ann'], encode({ t: 'right', turn: 1, player: 'bob' }));
  bobsLink.send(['ann'], encode({ t: 'word', turn: 1, word: 'x' }));
  world.run(300);
  expect(world.get('ann').drawing.ops).toHaveLength(0);
  expect(world.get('ann').match).toMatchObject({ phase: 'drawing', word: null });
  expect(world.get('ann').match!.players.every((p) => p.score === 0)).toBe(true);
});

test('undo brings back a cleared drawing', () => {
  const world = new World(['ann', 'bob']);
  world.get('ann').start(SETTINGS);
  world.run(200);
  const drawer = world.beginDrawing();
  for (const op of [line(1), line(2), { k: 'clear' }, { k: 'undo' }, { k: 'undo' }] as Op[])
    drawer.draw(op);
  world.run(300);
  expect(world.get('bob').drawing.strokes).toEqual([{ color: 0, size: 1, at: [1, 1, 6, 6] }]);
});

describe('when things go wrong', () => {
  test('a quarter of all messages is lost and the rest is out of order', () => {
    const chance = seeded(3);
    const world = new World(['ann', 'bob', 'cat', 'dan'], {
      delayMs: () => 10 + chance() * 300,
      loses: () => chance() < 0.25,
    });
    world.run(5000);
    world.get('bob').start({ rounds: 2, drawSeconds: 40 });
    const turns = new Set<number>();
    for (let step = 0; step < 6000 && world.get('ann').match?.phase !== 'finished'; step++) {
      world.run(100);
      for (const game of world.games.values()) {
        if (game.choices.length) game.pick(game.choices[0]!);
        if (game.isDrawer && game.leftMs() > 20_000 && step % 3 === 0) game.draw(line(step % 900));
      }
      const { match } = world.get('ann');
      if (
        match?.phase === 'drawing' &&
        !turns.has(match.turn) &&
        world.get('ann').leftMs() < 8000
      ) {
        turns.add(match.turn);
        const drawer = world.get(match.drawer);
        expect(drawer.drawing.strokes.length).toBeGreaterThan(20);
        for (const game of world.games.values())
          expect(game.drawing.strokes).toEqual(drawer.drawing.strokes);
      }
    }
    world.run(10_000);
    expect(turns.size).toBe(8);
    expect(world.agreed().phase).toBe('finished');
  });

  test('the host leaves while drawing', () => {
    const world = new World(['ann', 'bob', 'cat']);
    world.get('ann').start(SETTINGS);
    world.run(200);
    world.beginDrawing();
    world.leave('ann');
    world.run(AWAY_AFTER_MS + 1000);
    expect(world.agreed()).toMatchObject({ host: 'bob', phase: 'reveal' });
    world.run(REVEAL_MS + 200);
    expect(world.agreed()).toMatchObject({ drawer: 'bob', phase: 'picking' });
    world.beginDrawing();
    world.get('cat').guess(world.get('bob').myWord!);
    world.run(300);
    expect(world.agreed().players.map((p) => p.score)).toEqual([0, 100, 100]);
  });

  test('the drawer leaves, and only one player stays', () => {
    const world = new World(['ann', 'bob']);
    world.get('bob').start(SETTINGS);
    world.run(200);
    world.beginDrawing();
    world.leave('bob');
    world.run(AWAY_AFTER_MS + 500);
    expect(world.get('ann').match!.phase).toBe('finished');
  });

  test('a player who loses the connection for a while gets back into the match', () => {
    const world = new World(['ann', 'bob', 'cat']);
    world.get('ann').start({ rounds: 1, drawSeconds: 120 });
    world.run(200);
    const drawer = world.beginDrawing();
    world.network.setOnline('cat', false);
    drawer.draw(line(1));
    world.run(AWAY_AFTER_MS + 5000);
    expect(world.get('cat').match!.phase).toBe('finished');
    world.network.setOnline('cat', true);
    world.run(4000);
    expect(world.agreed()).toMatchObject({ host: 'ann', phase: 'drawing' });
    expect(world.get('cat').drawing.strokes).toHaveLength(1);
  });

  test('someone joins in the middle, sees the drawing and gets a turn', () => {
    const world = new World(['ann', 'bob']);
    world.get('ann').start(SETTINGS);
    world.run(200);
    const drawer = world.beginDrawing();
    for (let i = 0; i < 50; i++) drawer.draw(line(i));
    world.run(1000);
    const cat = world.open('cat');
    world.run(4000);
    expect(cat.drawing.strokes).toHaveLength(50);
    expect(cat.canGuess).toBe(true);
    cat.guess(drawer.myWord!);
    world.run(200);
    expect(world.agreed().players.find((p) => p.id === 'cat')!.guessed).toBe(true);
    world.get('bob').guess(drawer.myWord!);
    world.run(2 * (REVEAL_MS + PICK_MS + 61_000));
    expect(world.agreed().drawer).toBe('cat');
  });

  test('the drawer reloads the page, which loses the word', () => {
    const world = new World(['ann', 'bob', 'cat']);
    world.get('bob').start(SETTINGS);
    world.run(200);
    expect(world.beginDrawing().me).toBe('bob');
    world.open('bob');
    world.run(AWAY_AFTER_MS + 4000);
    expect(world.agreed().players).toHaveLength(3);
    expect(world.agreed().turn).toBeGreaterThan(1);
  });

  test('two players press start at the same moment', () => {
    const world = new World(['ann', 'bob', 'cat']);
    world.get('cat').start(SETTINGS);
    world.get('bob').start(SETTINGS);
    world.run(300);
    expect(world.agreed().host).toBe('bob');
    world.beginDrawing();
  });

  test('messages that make no sense are dropped', () => {
    const bad = [
      'nonsense',
      '{}',
      'null',
      '{"t":"here"}',
      '{"t":"match","match":{}}',
      '{"t":"ink","turn":1,"from":0,"ops":[{"k":"start","color":99,"size":0,"at":[1,1]}]}',
      '{"t":"ink","turn":1,"from":0,"ops":[{"k":"more","at":[1,"x"]}]}',
      `{"t":"guess","turn":1,"text":"${'x'.repeat(500)}"}`,
    ];
    for (const text of bad) expect(decode(new TextEncoder().encode(text))).toBeUndefined();
  });
});
