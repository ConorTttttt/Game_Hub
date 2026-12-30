import { Drawing, MAX_OPS, type Op } from './drawing';
import type { Link, Peer, PlayerId } from './link';
import {
  cleanName,
  decode,
  encode,
  MAX_PLAYERS,
  MAX_TEXT,
  type Match,
  type MatchPlayer,
  type Message,
  type Settings,
} from './messages';
import { hintCount, judge, maskWord, pickWords } from './words';

export const PICK_MS = 15_000;
export const REVEAL_MS = 6_000;
/** Time for the drawer's last message to arrive before the host goes on without it. */
const GRACE_MS = 3_000;
const HERE_EVERY_MS = 2_000;
export const AWAY_AFTER_MS = 9_000;
const ASK_AGAIN_MS = 400;
const INK_EVERY_MS = 40;
const MAX_GUESSES_PER_SECOND = 4;
const FEED_LENGTH = 100;

export type FeedItem = { n: number } & (
  | { kind: 'guess'; player: PlayerId; text: string }
  | { kind: 'right'; player: PlayerId }
  | { kind: 'close'; text: string }
  | { kind: 'turn'; player: PlayerId }
  | { kind: 'word'; word: string }
);
type NewFeedItem = FeedItem extends infer T
  ? T extends { n: number }
    ? Omit<T, 'n'>
    : never
  : never;

interface Secret {
  match: string;
  turn: number;
  choices: string[];
  word: string | null;
  shown: Set<number>;
}

/**
 * One player's side of the game.
 *
 * One player, the host, keeps the score and the time. The drawer alone knows the word, so guesses
 * go to the drawer, who tells the host who was right. If the host leaves, the next player goes on
 * from the last state that everyone has.
 *
 * Call `tick` a few times a second.
 */
export class Game {
  match: Match | undefined;
  drawing = new Drawing();
  readonly feed: FeedItem[] = [];

  private phaseEndsAt = 0;
  private readonly seen = new Map<PlayerId, { at: number; name: string }>();
  private secret: Secret | undefined;
  private readonly used = new Set<string>();
  private readonly listeners = new Set<() => void>();
  private readonly guessTimes = new Map<PlayerId, number[]>();
  private lastHere = -Infinity;
  private lastAsk = -Infinity;
  private lastInk = -Infinity;
  private inkSent = 0;
  /** How long the drawing is known to be, from what its drawer sent. */
  private inkKnown = 0;
  private feedCount = 0;

  constructor(
    private readonly link: Link,
    private readonly now: () => number = () => performance.now(),
    private readonly random: () => number = Math.random,
  ) {
    link.onMessage((from, data) => {
      const message = decode(data);
      if (message && from !== this.me) this.receive(from, message);
    });
  }

  // --- What the screen shows ---

  get me(): PlayerId {
    return this.link.me.id;
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Everyone who has the game open, this player first. */
  present(): Peer[] {
    const others = [...this.seen]
      .filter(([id]) => this.isPresent(id))
      .map(([id, { name }]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
    return [{ id: this.me, name: cleanName(this.link.me.name) }, ...others];
  }

  isPresent(id: PlayerId): boolean {
    return id === this.me || this.now() - (this.seen.get(id)?.at ?? -Infinity) < AWAY_AFTER_MS;
  }

  nameOf(id: PlayerId): string {
    return (
      this.match?.players.find((p) => p.id === id)?.name ?? this.seen.get(id)?.name ?? 'Player'
    );
  }

  get playing(): boolean {
    return !!this.match && this.match.phase !== 'finished';
  }

  get isDrawer(): boolean {
    return this.playing && this.match!.drawer === this.me;
  }

  get canGuess(): boolean {
    return (
      this.match?.phase === 'drawing' &&
      !this.isDrawer &&
      this.match.players.some((p) => p.id === this.me && !p.guessed)
    );
  }

  /** The words that the drawer can pick from. */
  get choices(): string[] {
    return this.match?.phase === 'picking' ? (this.mySecret?.choices ?? []) : [];
  }

  /** The word that this player is drawing. */
  get myWord(): string | null {
    return this.mySecret?.word ?? null;
  }

  leftMs(): number {
    return Math.max(0, this.phaseEndsAt - this.now());
  }

  // --- What the player does ---

  start(settings: Settings): void {
    if (this.playing || this.present().length < 2) return;
    this.used.clear();
    const match: Match = {
      id: Math.floor(this.random() * 2 ** 48).toString(36),
      host: this.me,
      term: (this.match?.term ?? 0) + 1,
      rev: 0,
      settings,
      phase: 'reveal',
      round: 1,
      turn: this.match?.turn ?? 0,
      drawer: this.me,
      mask: '',
      word: null,
      leftMs: 0,
      players: this.present().slice(0, MAX_PLAYERS).map(newPlayer),
    };
    this.nextTurn(match);
  }

  pick(word: string): void {
    const secret = this.mySecret;
    if (!secret || secret.word || !secret.choices.includes(word)) return;
    secret.word = word;
    this.used.add(word);
    this.tellHost({ t: 'picked', turn: secret.turn, mask: maskWord(word, secret.shown) });
    this.changed();
  }

  /** The drawer ends the turn early. */
  giveUp(): void {
    const secret = this.mySecret;
    if (secret?.word && this.match!.phase === 'drawing')
      this.tellHost({ t: 'word', turn: secret.turn, word: secret.word });
  }

  guess(text: string): void {
    const trimmed = text.trim().slice(0, MAX_TEXT);
    if (!trimmed || !this.canGuess) return;
    this.send([this.match!.drawer], { t: 'guess', turn: this.match!.turn, text: trimmed });
  }

  draw(op: Op): void {
    if (!this.isDrawer || this.match!.phase !== 'drawing' || this.drawing.ops.length >= MAX_OPS)
      return;
    this.drawing.add(op);
    this.flushInk(false);
  }

  tick(): void {
    const now = this.now();
    if (now - this.lastHere >= HERE_EVERY_MS) {
      this.lastHere = now;
      this.sayHere();
      if (this.match?.host === this.me) this.publish(this.match);
    }
    if (this.playing) {
      this.takeOverIfHostLeft();
      if (this.match!.host === this.me) this.hostTick();
      this.drawerTick();
      this.askForInk();
    }
    this.changed();
  }

  // --- The network ---

  private send(to: PlayerId[], message: Message): void {
    const others = to.filter((id) => id !== this.me);
    if (others.length) this.link.send(others, encode(message));
    if (others.length < to.length) this.receive(this.me, message);
  }

  private get others(): PlayerId[] {
    return this.link.peers().map((p) => p.id);
  }

  private tellHost(message: Message): void {
    if (this.match) this.send([this.match.host], message);
  }

  private sayHere(to = this.others): void {
    const drawing = this.isDrawer ? { turn: this.match!.turn, ops: this.inkSent } : {};
    const lost = this.match ? {} : { lost: true };
    this.send(to, { t: 'here', name: cleanName(this.link.me.name), ...drawing, ...lost });
  }

  private receive(from: PlayerId, m: Message): void {
    const isNew = from !== this.me && !this.isPresent(from);
    if (from !== this.me) {
      const name = m.t === 'here' ? m.name : (this.seen.get(from)?.name ?? this.peerName(from));
      this.seen.set(from, { at: this.now(), name: cleanName(name) });
    }
    if (isNew) {
      this.sayHere([from]);
      if (this.match?.host === this.me) this.send([from], this.matchMessage(this.match));
    }

    if (m.t === 'here') {
      const { match } = this;
      // Tells a reloaded page about the match, even if it was the host's.
      if (m.lost && this.playing && !isNew && (match!.host === this.me || match!.host === from))
        this.send([from], this.matchMessage(match!));
      if (this.isDrawing(from, m.turn)) this.inkKnown = Math.max(this.inkKnown, m.ops ?? 0);
    } else if (m.t === 'match') {
      if (m.match.host === from) this.accept(m.match);
      else if (m.match.host === this.me && !this.match) {
        this.accept(m.match);
        this.publish({ ...m.match, term: m.match.term + 1 });
      }
    } else if (this.match && this.playing && m.turn === this.match.turn) {
      this.receiveTurnMessage(from, m, this.match);
    }
    this.changed();
  }

  private receiveTurnMessage(
    from: PlayerId,
    m: Exclude<Message, { t: 'here' | 'match' }>,
    match: Match,
  ): void {
    const fromDrawer = from === match.drawer;
    const isHost = match.host === this.me;
    switch (m.t) {
      case 'picked':
        if (!isHost || !fromDrawer) return;
        if (match.phase === 'picking') {
          this.setPhase({ ...match, mask: m.mask }, 'drawing', match.settings.drawSeconds * 1000);
        } else if (match.phase === 'drawing' && match.mask !== m.mask) {
          this.publish({ ...match, mask: m.mask });
        }
        return;
      case 'right':
        if (isHost && fromDrawer && match.phase === 'drawing') this.score(match, m.player);
        return;
      case 'word':
        if (!isHost || !fromDrawer) return;
        if (match.phase === 'drawing') this.endTurn({ ...match, word: m.word || null });
        else if (match.phase === 'reveal' && match.word === null && m.word)
          this.publish({ ...match, word: m.word });
        return;
      case 'guess':
        if (this.isDrawer) this.judgeGuess(from, m.text, match);
        return;
      case 'close':
        if (fromDrawer) this.addToFeed({ kind: 'close', text: m.text });
        return;
      case 'wrong':
        if (fromDrawer) this.addToFeed({ kind: 'guess', player: m.player, text: m.text });
        return;
      case 'ink':
        if (!fromDrawer || this.isDrawer) return;
        this.drawing.receive(m.from, m.ops);
        this.inkKnown = Math.max(this.inkKnown, m.from + m.ops.length);
        return;
      case 'resend':
        if (this.isDrawer && m.from < this.inkSent)
          this.sendInk([from], m.from, this.drawing.ops.slice(m.from, this.inkSent));
    }
  }

  private peerName(id: PlayerId): string {
    return this.link.peers().find((p) => p.id === id)?.name ?? 'Player';
  }

  private isDrawing(id: PlayerId, turn: number | undefined): boolean {
    return this.playing && this.match!.drawer === id && this.match!.turn === turn;
  }

  private askForInk(): void {
    if (this.isDrawer || this.drawing.ops.length >= this.inkKnown) return;
    if (this.now() - this.lastAsk < ASK_AGAIN_MS) return;
    this.lastAsk = this.now();
    this.send([this.match!.drawer], {
      t: 'resend',
      turn: this.match!.turn,
      from: this.drawing.ops.length,
    });
  }

  /** Takes over a newer state of the match, whoever it came from. */
  private accept(next: Match): void {
    const old = this.match;
    if (old && !isNewer(next, old)) return;
    this.match = next;
    this.phaseEndsAt = this.now() + next.leftMs;

    if (old?.id !== next.id) this.feed.length = 0;
    if (old?.id !== next.id || old.turn !== next.turn) {
      this.drawing = new Drawing();
      this.inkSent = 0;
      this.inkKnown = 0;
      this.lastAsk = -Infinity;
      this.guessTimes.clear();
      if (next.phase !== 'finished') this.addToFeed({ kind: 'turn', player: next.drawer });
    } else {
      for (const p of next.players) {
        const before = old.players.find((o) => o.id === p.id);
        if (p.guessed && !before?.guessed) this.addToFeed({ kind: 'right', player: p.id });
      }
    }
    if (next.word !== null) {
      this.used.add(next.word);
      if (old?.word !== next.word || old.turn !== next.turn)
        this.addToFeed({ kind: 'word', word: next.word });
    }
    if (next.phase === 'picking' && next.drawer === this.me && !this.mySecret) {
      this.secret = {
        match: next.id,
        turn: next.turn,
        choices: pickWords(3, this.used, this.random),
        word: null,
        shown: new Set(),
      };
    }
  }

  // --- The drawer ---

  private get mySecret(): Secret | undefined {
    const { secret, match } = this;
    return this.isDrawer && secret?.match === match!.id && secret.turn === match!.turn
      ? secret
      : undefined;
  }

  private drawerTick(): void {
    if (!this.isDrawer) return;
    const { phase, turn, settings, word, mask } = this.match!;
    const secret = this.mySecret;
    if (!secret) {
      // The page was reloaded, which loses the word.
      if (phase === 'drawing') this.tellHost({ t: 'word', turn, word: '' });
      return;
    }
    this.flushInk(true);
    if (phase === 'picking') {
      if (secret.word)
        this.tellHost({ t: 'picked', turn, mask: maskWord(secret.word, secret.shown) });
      else if (this.leftMs() === 0) this.pick(secret.choices[0]!);
    } else if (phase === 'drawing' && secret.word) {
      const gone = 1 - this.leftMs() / (settings.drawSeconds * 1000);
      if (secret.shown.size < hintCount(secret.word, gone)) this.showLetter(secret, secret.word);
      const current = maskWord(secret.word, secret.shown);
      if (mask !== current) this.tellHost({ t: 'picked', turn, mask: current });
    } else if (phase === 'reveal' && word === null && secret.word) {
      this.tellHost({ t: 'word', turn, word: secret.word });
    }
  }

  private showLetter(secret: Secret, word: string): void {
    const hidden = [...word].flatMap((c, i) => (c === ' ' || secret.shown.has(i) ? [] : [i]));
    secret.shown.add(hidden[Math.floor(this.random() * hidden.length)]!);
  }

  private judgeGuess(from: PlayerId, text: string, match: Match): void {
    const word = this.mySecret?.word;
    const player = match.players.find((p) => p.id === from);
    if (!word || match.phase !== 'drawing' || !player || player.guessed || from === this.me) return;

    const recent = (this.guessTimes.get(from) ?? []).filter((at) => this.now() - at < 1000);
    if (recent.length >= MAX_GUESSES_PER_SECOND) return;
    this.guessTimes.set(from, [...recent, this.now()]);

    const verdict = judge(text, word);
    if (verdict === 'right') {
      this.tellHost({ t: 'right', turn: match.turn, player: from });
      return;
    }
    // A near miss would give the word away to the others.
    if (verdict === 'close') {
      this.send([from], { t: 'close', turn: match.turn, text });
      return;
    }
    this.send([this.me, ...this.others], { t: 'wrong', turn: match.turn, player: from, text });
  }

  /** Sends new steps of the drawing, a few together. */
  private flushInk(evenIfRecent: boolean): void {
    if (this.inkSent === this.drawing.ops.length) return;
    if (!evenIfRecent && this.now() - this.lastInk < INK_EVERY_MS) return;
    this.lastInk = this.now();
    const from = this.inkSent;
    this.inkSent = this.drawing.ops.length;
    this.sendInk(this.others, from, this.drawing.ops.slice(from));
  }

  private sendInk(to: PlayerId[], from: number, ops: Op[]): void {
    const STEP = 1000;
    for (let i = 0; i < ops.length; i += STEP)
      this.send(to, {
        t: 'ink',
        turn: this.match!.turn,
        from: from + i,
        ops: ops.slice(i, i + STEP),
      });
  }

  // --- The host ---

  private matchMessage(match: Match): Message {
    return { t: 'match', match: { ...match, leftMs: Math.round(this.leftMs()) } };
  }

  /** Makes a changed match the current one, here and for everyone else. */
  private publish(match: Match): void {
    const next = { ...match, rev: match.rev + 1, leftMs: Math.round(this.leftMs()) };
    this.accept(next);
    this.send(this.others, { t: 'match', match: next });
  }

  private setPhase(match: Match, phase: Match['phase'], ms: number): void {
    this.phaseEndsAt = this.now() + ms;
    this.publish({ ...match, phase });
  }

  private takeOverIfHostLeft(): void {
    const match = this.match!;
    if (this.isPresent(match.host)) return;
    if (this.present().length < 2) {
      // Perhaps it is this player who lost the connection. The match keeps its number, so that a
      // later state from the others brings it back.
      this.match = { ...match, phase: 'finished' };
      return;
    }
    const next = match.players.find((p) => this.isPresent(p.id));
    if (next?.id === this.me) this.publish({ ...match, host: this.me, term: match.term + 1 });
  }

  private hostTick(): void {
    this.addNewPlayers();
    const match = this.match!;
    const overdue = this.now() - this.phaseEndsAt;
    const drawerLeft = !this.isPresent(match.drawer);
    if (match.phase === 'picking') {
      if (drawerLeft || overdue > GRACE_MS) this.endTurn(match);
    } else if (match.phase === 'drawing') {
      const guessing = match.players.some(
        (p) => p.id !== match.drawer && !p.guessed && this.isPresent(p.id),
      );
      if (drawerLeft || !guessing || overdue >= 0) this.endTurn(match);
    } else if (match.phase === 'reveal' && overdue >= 0) this.nextTurn(match);
  }

  private addNewPlayers(): void {
    const match = this.match!;
    const joined = this.present().filter((p) => !match.players.some((q) => q.id === p.id));
    const room = MAX_PLAYERS - match.players.length;
    if (joined.length && room > 0)
      this.publish({
        ...match,
        players: [...match.players, ...joined.slice(0, room).map(newPlayer)],
      });
  }

  private score(match: Match, id: PlayerId): void {
    if (id === match.drawer || !match.players.some((p) => p.id === id && !p.guessed)) return;
    const share = this.leftMs() / (match.settings.drawSeconds * 1000);
    const gained = 50 + Math.round(50 * Math.min(1, share));
    this.publish({
      ...match,
      players: match.players.map((p) =>
        p.id === id ? { ...p, guessed: true, gained, score: p.score + gained } : p,
      ),
    });
  }

  private endTurn(match: Match): void {
    const guessers = match.players.filter(
      (p) => p.id !== match.drawer && (p.guessed || this.isPresent(p.id)),
    );
    // The drawer earns what the guessers earned on average, so a clear drawing pays off.
    const total = guessers.reduce((sum, p) => sum + p.gained, 0);
    const gained = guessers.length ? Math.round(total / guessers.length) : 0;
    this.setPhase(
      {
        ...match,
        players: match.players.map((p) =>
          p.id === match.drawer ? { ...p, gained, score: p.score + gained } : p,
        ),
      },
      'reveal',
      REVEAL_MS,
    );
  }

  private nextTurn(match: Match): void {
    const here = (p: MatchPlayer) => this.isPresent(p.id);
    let { round, players } = match;
    if (!players.some((p) => here(p) && !p.drawn)) {
      round++;
      players = players.map((p) => ({ ...p, drawn: false }));
    }
    const drawer = players.find((p) => here(p) && !p.drawn);
    if (!drawer || round > match.settings.rounds || players.filter(here).length < 2) {
      this.setPhase(match, 'finished', 0);
      return;
    }
    this.setPhase(
      {
        ...match,
        round,
        turn: match.turn + 1,
        drawer: drawer.id,
        mask: '',
        word: null,
        players: players.map((p) => ({
          ...p,
          guessed: false,
          gained: 0,
          drawn: p.drawn || p.id === drawer.id,
        })),
      },
      'picking',
      PICK_MS,
    );
  }

  // --- Telling the screen ---

  private addToFeed(item: NewFeedItem): void {
    this.feed.push({ ...item, n: this.feedCount++ } as FeedItem);
    if (this.feed.length > FEED_LENGTH) this.feed.shift();
  }

  private changed(): void {
    for (const listener of this.listeners) listener();
  }
}

function newPlayer({ id, name }: Peer): MatchPlayer {
  return { id, name, score: 0, gained: 0, guessed: false, drawn: false };
}

/** Of two hosts in the same term, everyone keeps the one with the lower id. */
function isNewer(a: Match, b: Match): boolean {
  if (a.term !== b.term) return a.term > b.term;
  if (a.host !== b.host) return a.host < b.host;
  return a.rev > b.rev;
}
