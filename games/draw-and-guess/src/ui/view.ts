import { COLORS } from '../game/drawing';
import type { FeedItem, Game } from '../game/game';
import type { PlayerId } from '../game/link';
import { MAX_TEXT, ROUND_CHOICES, TIME_CHOICES, type MatchPlayer } from '../game/messages';
import { fill, h } from './dom';
import { icon } from './icons';
import { Paper } from './paper';
import './style.css';

const COLOR_NAMES = [
  'Black',
  'Grey',
  'White (rubber)',
  'Red',
  'Orange',
  'Yellow',
  'Green',
  'Light blue',
  'Blue',
  'Purple',
  'Pink',
  'Brown',
];
const SIZE_NAMES = ['Thin', 'Medium', 'Thick', 'Very thick'];
const TICK_MS = 100;

/** Shows the game in `root` and keeps it running. Returns a function that ends it. */
export function mount(root: HTMLElement, game: Game): () => void {
  const settings = { rounds: 2, drawSeconds: 80 };

  const round = h('span', { class: 'round' });
  const word = h('div', { class: 'word', 'data-testid': 'word' });
  const clock = h('span', { class: 'clock', role: 'timer' });
  const canvas = h('canvas', { width: 1000, height: 700, 'aria-label': 'Drawing' });
  const sheet = h('div', { class: 'sheet', 'data-testid': 'sheet' });
  const tools = h('div', { class: 'tools' });
  const players = h('ul', { class: 'players', 'aria-label': 'Players' });
  const feed = h('ol', { class: 'feed', 'aria-live': 'polite', 'data-testid': 'feed' });
  const input = h('input', {
    type: 'text',
    maxlength: MAX_TEXT,
    'aria-label': 'Your guess',
    autocomplete: 'off',
    spellcheck: 'false',
  });
  const form = h(
    'form',
    {
      class: 'guess',
      submit: (e: SubmitEvent) => {
        e.preventDefault();
        game.guess(input.value);
        input.value = '';
      },
    },
    input,
    h('button', { 'aria-label': 'Send guess' }, icon('send')),
  );

  const paper = new Paper(canvas, (op) => game.draw(op));
  const undo = () => game.draw({ k: 'undo' });
  fill(tools, 'tools', () => [
    choice(
      'Colour',
      'colors',
      COLOR_NAMES,
      0,
      (button, i) => {
        button.style.setProperty('--c', COLORS[i]!);
      },
      (i) => (paper.color = i),
    ),
    choice(
      'Pen size',
      'sizes',
      SIZE_NAMES,
      1,
      (button, i) => {
        button.style.setProperty('--d', `${[5, 10, 17, 25][i]}px`);
      },
      (i) => (paper.size = i),
    ),
    h(
      'span',
      { class: 'actions' },
      h('button', { type: 'button', click: undo }, icon('undo'), 'Undo'),
      h(
        'button',
        { type: 'button', click: () => game.draw({ k: 'clear' }) },
        icon('clear'),
        'Clear',
      ),
      h('button', { type: 'button', click: () => game.giveUp() }, 'Give up'),
    ),
  ]);

  const element = h(
    'main',
    { class: 'dg', tabindex: -1 },
    h('header', {}, round, word, clock),
    h('section', { class: 'desk' }, h('div', { class: 'paper' }, canvas, sheet), tools),
    h('aside', {}, players, feed, form),
  );
  element.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'z' && game.isDrawer) {
      e.preventDefault();
      undo();
    }
  });
  root.classList.add('dg-root');
  root.replaceChildren(element);

  function render(): void {
    const { match, playing } = game;
    const phase = playing ? match!.phase : match ? 'finished' : 'lobby';
    const drawing = game.isDrawer && phase === 'drawing';
    element.dataset.phase = phase;
    element.toggleAttribute('data-drawer', game.isDrawer);

    paper.enabled = drawing;
    paper.show(game.drawing);
    tools.inert = !drawing;

    round.textContent = playing ? `Round ${match!.round} of ${match!.settings.rounds}` : '';
    const seconds = Math.ceil(game.leftMs() / 1000);
    clock.textContent = phase === 'drawing' || phase === 'picking' ? String(seconds) : '';
    clock.toggleAttribute('data-late', phase === 'drawing' && seconds <= 10);
    const total = phase === 'drawing' ? match!.settings.drawSeconds * 1000 : 0;
    element.style.setProperty('--left', total ? String(game.leftMs() / total) : '0');

    renderWord(phase);
    renderSheet(phase);
    renderPlayers(phase);
    renderFeed();
    renderForm(phase);
  }

  function renderWord(phase: string): void {
    const { match, myWord } = game;
    const shown = phase === 'drawing' ? (myWord ?? match!.mask) : '';
    fill(word, [phase, shown, !!myWord], () => {
      if (phase !== 'drawing') return [h('h1', {}, 'Draw and Guess')];
      if (myWord) return [h('small', {}, 'Draw this'), h('strong', {}, myWord)];
      const parts = shown.split(' ');
      return [
        h(
          'span',
          { class: 'mask', role: 'img', 'aria-label': maskLabel(shown) },
          ...parts.map((part) =>
            h('span', {}, ...[...part].map((c) => h('i', {}, c === '_' ? '\u00a0' : c))),
          ),
        ),
        h('small', {}, parts.map((part) => part.length).join(' + '), ' letters'),
      ];
    });
  }

  function renderSheet(phase: string): void {
    const { match } = game;
    sheet.hidden = phase === 'drawing';
    if (phase === 'lobby') renderLobby();
    else if (phase === 'finished') renderEnd(match!.players);
    else if (phase === 'picking') {
      const { choices } = game;
      fill(sheet, [phase, match!.turn, choices, match!.drawer], () =>
        choices.length
          ? [
              h('h2', {}, 'Your turn to draw'),
              h('p', {}, 'Pick a word. Only you can see it.'),
              h(
                'div',
                { class: 'choices' },
                ...choices.map((w) => h('button', { click: () => game.pick(w) }, w)),
              ),
            ]
          : [
              h('span', { class: 'big' }, badge(match!.drawer)),
              h('h2', {}, `${game.nameOf(match!.drawer)} is picking a word`),
            ],
      );
    } else if (phase === 'reveal') {
      fill(sheet, [phase, match!.turn, match!.word, match!.players], () => [
        h('p', {}, match!.word === null ? 'This turn is over' : 'It was'),
        match!.word !== null && h('h2', { class: 'answer' }, match!.word),
        h(
          'ul',
          { class: 'gains' },
          ...[...match!.players]
            .sort((a, b) => b.gained - a.gained)
            .slice(0, 6)
            .map((p) =>
              h('li', p.gained ? {} : { class: 'none' }, nameFor(p.id), h('b', {}, `+${p.gained}`)),
            ),
        ),
      ]);
    }
  }

  function renderLobby(): void {
    const people = game.present();
    fill(sheet, ['lobby', people, settings], () => [
      doodle(),
      ...startForm(people.length, 'Start'),
    ]);
  }

  function startForm(count: number, label: string): (Node | false)[] {
    return [
      h(
        'div',
        { class: 'settings' },
        pick('Rounds', ROUND_CHOICES, settings.rounds, String, (v) => (settings.rounds = v)),
        pick(
          'Time to draw',
          TIME_CHOICES,
          settings.drawSeconds,
          (v) => `${v} s`,
          (v) => {
            settings.drawSeconds = v;
          },
        ),
      ),
      h(
        'button',
        { class: 'go', disabled: count < 2, click: () => game.start({ ...settings }) },
        label,
      ),
      count < 2 && h('p', { class: 'wait' }, 'Waiting for one more player to open the game'),
    ];
  }

  function renderEnd(all: MatchPlayer[]): void {
    const ranked = [...all].sort((a, b) => b.score - a.score);
    const count = game.present().length;
    fill(sheet, ['finished', ranked.map((p) => [p.id, p.score]), count > 1, settings], () => {
      const best = ranked[0]?.score ?? 0;
      const winners = ranked.filter((p) => p.score === best);
      const title =
        best === 0
          ? 'Nobody scored'
          : winners.length > 1
            ? 'It is a tie'
            : winners[0]!.id === game.me
              ? 'You win'
              : `${winners[0]!.name} wins`;
      return [
        h('h2', { class: 'answer' }, title),
        h(
          'ol',
          { class: 'gains' },
          ...ranked.slice(0, 6).map((p) => h('li', {}, nameFor(p.id), h('b', {}, String(p.score)))),
        ),
        ...startForm(count, 'Play again'),
      ];
    });
  }

  function renderPlayers(phase: string): void {
    const { match, playing } = game;
    const rows = playing
      ? [...match!.players]
          .sort((a, b) => b.score - a.score)
          .map((p) => ({
            id: p.id,
            score: p.score as number | null,
            draws: p.id === match!.drawer,
            guessed: p.guessed,
            away: !game.isPresent(p.id),
          }))
      : game
          .present()
          .map(({ id }) => ({ id, score: null, draws: false, guessed: false, away: false }));
    fill(players, [phase === 'lobby', rows, rows.map((r) => game.nameOf(r.id))], () =>
      rows.map((r) =>
        h(
          'li',
          { ...(r.guessed && { class: 'got' }), ...(r.away && { 'data-away': true }) },
          badge(r.id),
          nameFor(r.id),
          r.draws && h('span', { class: 'mark', title: 'Drawing' }, icon('pencil')),
          r.guessed && h('span', { class: 'mark', title: 'Guessed it' }, icon('check')),
          r.away && h('small', {}, 'away'),
          r.score !== null && h('b', {}, String(r.score)),
        ),
      ),
    );
  }

  function renderFeed(): void {
    const items = game.feed;
    feed.hidden = !items.length;
    const atEnd = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 40;
    if (fill(feed, [items[0]?.n, items.at(-1)?.n], () => items.map(feedLine)) && atEnd)
      feed.scrollTop = feed.scrollHeight;
  }

  function feedLine(item: FeedItem): HTMLElement {
    switch (item.kind) {
      case 'guess':
        return h('li', {}, h('b', {}, nameFor(item.player)), ' ', item.text);
      case 'right':
        return h(
          'li',
          { class: 'right' },
          item.player === game.me ? 'You guessed it' : `${game.nameOf(item.player)} guessed it`,
        );
      case 'close':
        return h('li', { class: 'close' }, h('b', {}, item.text), ' is close');
      case 'turn':
        return h(
          'li',
          { class: 'turn' },
          item.player === game.me ? 'Your turn to draw' : `${game.nameOf(item.player)} draws`,
        );
      case 'word':
        return h('li', { class: 'turn' }, 'The word was ', h('b', {}, item.word));
    }
  }

  let couldGuess = false;
  function renderForm(phase: string): void {
    const can = game.canGuess;
    form.hidden = phase === 'lobby' || phase === 'finished' || game.isDrawer;
    form.toggleAttribute('data-off', !can);
    input.placeholder = can
      ? 'Type your guess'
      : phase === 'drawing'
        ? 'You guessed it'
        : 'Not yet';
    if (can && !couldGuess && document.hasFocus() && !root.hasAttribute('data-no-focus'))
      input.focus({ preventScroll: true });
    couldGuess = can;
  }

  function nameFor(id: PlayerId): string {
    return id === game.me
      ? `${game.nameOf(id) === 'Player' ? game.present()[0]!.name : game.nameOf(id)} (you)`
      : game.nameOf(id);
  }

  function badge(id: PlayerId): HTMLElement {
    const name = id === game.me ? game.present()[0]!.name : game.nameOf(id);
    const el = h('span', { class: 'badge', 'aria-hidden': 'true' }, [...name][0]!.toUpperCase());
    const hash = [...id].reduce((sum, c) => (sum * 31 + c.charCodeAt(0)) >>> 0, 7);
    el.style.setProperty(
      '--c',
      ['#e5383b', '#f77f00', '#38a34a', '#0e8fa6', '#8e44ec', '#d6457f'][hash % 6]!,
    );
    return el;
  }

  let frame = 0;
  const stopListening = game.onChange(() => {
    frame ||= requestAnimationFrame(() => {
      frame = 0;
      render();
    });
  });
  const timer = setInterval(() => game.tick(), TICK_MS);
  render();
  return () => {
    clearInterval(timer);
    stopListening();
    cancelAnimationFrame(frame);
    root.replaceChildren();
  };

  /** A row of buttons of which one is on. */
  function choice(
    label: string,
    kind: string,
    names: readonly string[],
    first: number,
    style: (button: HTMLButtonElement, i: number) => void,
    choose: (i: number) => void,
  ): HTMLElement {
    const buttons = names.map((name, i) => {
      const button = h('button', {
        type: 'button',
        title: name,
        'aria-label': name,
        'aria-pressed': String(i === first),
        click: () => {
          choose(i);
          buttons.forEach((b, j) => b.setAttribute('aria-pressed', String(i === j)));
        },
      });
      style(button, i);
      return button;
    });
    return h('span', { class: kind, role: 'group', 'aria-label': label }, ...buttons);
  }

  function pick(
    label: string,
    values: number[],
    current: number,
    text: (value: number) => string,
    choose: (value: number) => void,
  ): HTMLElement {
    return h(
      'div',
      { role: 'group', 'aria-label': label },
      h('span', {}, label),
      ...values.map((value) =>
        h(
          'button',
          {
            type: 'button',
            'aria-pressed': String(value === current),
            click: () => {
              choose(value);
              render();
            },
          },
          text(value),
        ),
      ),
    );
  }
}

function maskLabel(mask: string): string {
  return [...mask].map((c) => (c === '_' ? 'blank' : c === ' ' ? 'space' : c)).join(' ');
}

/** A cat, drawn with the pens of the game. */
function doodle(): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 420 210');
  svg.setAttribute('class', 'doodle');
  svg.setAttribute('aria-hidden', 'true');
  const strokes: [string, string, number][] = [
    ['M20 186c60-8 120 6 190-1s120 4 190-3', '#38a34a', 7],
    ['M352 62c14-18 40-8 38 14s-30 28-40 12-4-20 2-26', '#ffcf33', 13],
    ['M352 32l-4-16M392 40l12-12M404 74l15 3M330 56l-14-7', '#f77f00', 6],
    [
      'M112 96c-6-22-8-40-4-58 14 6 24 14 32 24 14-4 30-4 44 1 8-11 18-19 33-24 3 20 1 38-6 56 14 40-14 62-50 62s-62-22-49-61z',
      '#1b1b1f',
      7,
    ],
    [
      'M205 140c44-10 78 4 82 44M150 184c-14-6-18-18-14-34M178 184v-22M232 186c-2-8-1-14 3-20',
      '#1b1b1f',
      7,
    ],
    ['M286 176c34 2 42-22 28-42-8-12-22-6-18 5', '#1b1b1f', 7],
    ['M141 100v9M183 100v9', '#1b1b1f', 10],
    ['M156 121h12l-6 7z', '#f06cab', 7],
    ['M162 129c-2 9-12 10-17 5M162 129c2 9 12 10 17 5', '#1b1b1f', 5],
    ['M118 118l-34-7M118 128l-35 5M206 118l34-8M207 128l34 4', '#7a7f87', 4],
  ];
  for (const [d, color, width] of strokes) {
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', d);
    path.setAttribute('stroke', color);
    path.setAttribute('stroke-width', String(width));
    svg.append(path);
  }
  return svg;
}
