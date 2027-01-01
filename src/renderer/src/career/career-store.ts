import type { AgentPubKeyB64 } from '@holochain/client';
import type { SignedResults } from '@theweave/api';
import { get, writable, type Readable } from '@holochain-open-dev/stores';
import { parseCareerMessage, type CareerClaim, type CareerMessage } from './career-messages.js';
import type { CareerMatch, CareerRecord } from './career-record.js';

const TELL_EVERY_MS = 20_000;
/** A match counts some seconds after it ended, once the reports of the others are here. */
const READ_EVERY_MS = 10_000;
export const RECENT_MATCHES = 20;

/** The network of signed results, seen from one player. Everything is read from this computer. */
export interface CareerConnection {
  /** My key in this network. */
  myKey: AgentPubKeyB64;
  record(player: AgentPubKeyB64): Promise<CareerRecord>;
  myMatches(limit: number): Promise<CareerMatch[]>;
  /** Signs that my key here belongs to `owner` in the lobby. */
  sign(owner: AgentPubKeyB64): Promise<string>;
  check(claim: CareerClaim, owner: AgentPubKeyB64): Promise<boolean>;
  /** For the game itself. */
  results: SignedResults;
}

export type CareerSettings = {
  /** Whether to take part in the network of signed results. */
  on: boolean;
  /** Whether friends and clan members may see which results are mine. */
  show: boolean;
  /**
   * The keys in the network of signed results of players whom I know from the lobby. Null: they
   * do not show their career.
   */
  players: Record<AgentPubKeyB64, AgentPubKeyB64 | null>;
};

export const NO_CAREER: CareerSettings = { on: false, show: true, players: {} };

export type CareerState = {
  status: 'off' | 'connecting' | 'on' | 'failed';
  settings: CareerSettings;
  myKey: AgentPubKeyB64 | undefined;
  /** Undefined until it was read. */
  mine: CareerRecord | undefined;
  matches: CareerMatch[];
  /** By key in the lobby. */
  records: Record<AgentPubKeyB64, CareerRecord>;
};

export interface CareerDeps {
  connect(): Promise<CareerConnection>;
  disconnect(): Promise<void>;
  /** My key in the lobby, while I am there. */
  lobbyKey(): AgentPubKeyB64 | undefined;
  /** My friends and the other members of my clan, by their keys in the lobby. */
  circle(): AgentPubKeyB64[];
  /** Who is in the lobby now. Nobody while I hide, because a message would give me away. */
  reachable(): AgentPubKeyB64[];
  send(content: string, to: AgentPubKeyB64[]): Promise<void>;
  loadSettings(): CareerSettings;
  saveSettings(settings: CareerSettings): void;
}

/**
 * My career in Ironhold and those of my friends and clan members. The results are in a network
 * that every player can read, but under keys that say nothing about whose they are. Only friends
 * and clan members tell each other their key, with a proof that it is theirs.
 */
export class CareerStore {
  private readonly _state = writable<CareerState>({
    status: 'off',
    settings: NO_CAREER,
    myKey: undefined,
    mine: undefined,
    matches: [],
    records: {},
  });
  readonly state: Readable<CareerState> = this._state;

  private connection: CareerConnection | undefined;
  private tellTimer: ReturnType<typeof setInterval> | undefined;
  private readTimer: ReturnType<typeof setInterval> | undefined;
  private watchers = 0;
  private reading = false;
  /** Who told me about their career since it was switched on or changed. The others are asked again. */
  private readonly heard = new Set<AgentPubKeyB64>();
  private claim: { owner: AgentPubKeyB64; claim: CareerClaim } | undefined;

  constructor(private readonly deps: CareerDeps) {
    this.patch({ settings: { ...NO_CAREER, ...deps.loadSettings() } });
  }

  private get now(): CareerState {
    return get(this._state);
  }

  private patch(change: Partial<CareerState>) {
    this._state.update((state) => ({ ...state, ...change }));
  }

  private save(change: Partial<CareerSettings>) {
    const settings = { ...this.now.settings, ...change };
    this.deps.saveSettings(settings);
    this.patch({ settings });
  }

  /** Goes on if it was on when Game Hub closed. */
  async resume() {
    if (this.now.settings.on) await this.turnOn();
  }

  async turnOn() {
    const { status } = this.now;
    if (status === 'on' || status === 'connecting') return;
    this.save({ on: true });
    this.patch({ status: 'connecting' });
    try {
      const connection = await this.deps.connect();
      if (!this.now.settings.on) {
        await this.deps.disconnect();
        this.patch({ status: 'off' });
        return;
      }
      this.connection = connection;
      this.patch({ status: 'on', myKey: connection.myKey });
    } catch (e) {
      this.patch({ status: 'failed' });
      throw e;
    }
    this.tellTimer = setInterval(() => void this.tell(), TELL_EVERY_MS);
    await Promise.all([this.tell(), this.read()]);
  }

  /** Takes me out of the network. My results stay, and count again when I come back. */
  async turnOff() {
    this.save({ on: false });
    const { connection } = this;
    if (!connection) {
      if (this.now.status === 'failed') this.patch({ status: 'off' });
      return;
    }
    clearInterval(this.tellTimer);
    this.connection = undefined;
    this.claim = undefined;
    this.heard.clear();
    this.patch({ status: 'off', myKey: undefined, mine: undefined, matches: [], records: {} });
    await this.deps.disconnect();
  }

  /** Whoever is offline now hears of the change when we next meet in the lobby. */
  async setShow(show: boolean) {
    this.save({ show });
    this.heard.clear();
    await this.tell();
  }

  /** What the game uses to record my matches. Undefined while I have no career. */
  get results(): SignedResults | undefined {
    return this.connection?.results;
  }

  /** Keeps the records fresh while somebody looks at them. Returns how to stop. */
  watch(): () => void {
    this.watchers += 1;
    this.readTimer ??= setInterval(() => void this.read(), READ_EVERY_MS);
    void this.read();
    let watching = true;
    return () => {
      if (!watching) return;
      watching = false;
      this.watchers -= 1;
      if (this.watchers > 0) return;
      clearInterval(this.readTimer);
      this.readTimer = undefined;
    };
  }

  /** Reads my record and those of everybody in my circle whose key I know. */
  async read() {
    const { connection } = this;
    if (!connection || this.reading) return;
    this.reading = true;
    try {
      const mine = await connection.record(connection.myKey);
      const matches = await connection.myMatches(RECENT_MATCHES);
      const records: CareerState['records'] = {};
      for (const agent of this.deps.circle()) {
        const player = this.now.settings.players[agent];
        if (player) records[agent] = await connection.record(player);
      }
      if (this.connection === connection) this.patch({ mine, matches, records });
    } catch (e) {
      console.warn('[career] The records could not be read', e);
    } finally {
      this.reading = false;
    }
  }

  /** Tells friends and clan members who are here and have not told me yet. */
  private async tell() {
    try {
      const circle = new Set(this.deps.circle());
      const to = this.deps.reachable().filter((a) => circle.has(a) && !this.heard.has(a));
      if (this.connection && to.length > 0) await this.sendMine(true, to);
    } catch (e) {
      console.warn('[career] My career could not be shown', e);
    }
  }

  /** Returns whether the message was about careers. */
  receive(from: AgentPubKeyB64, content: string): boolean {
    const message = parseCareerMessage(content);
    if (!message) return false;
    this.handle(from, message).catch((e) => console.warn('[career] A message failed', e));
    return true;
  }

  private async handle(from: AgentPubKeyB64, { claim, ask }: CareerMessage) {
    const { connection } = this;
    if (!connection || !this.deps.circle().includes(from)) return;
    if (claim && !(await connection.check(claim, from))) return;
    if (this.connection !== connection) return;
    this.heard.add(from);
    const player = claim?.player ?? null;
    const { players } = this.now.settings;
    if (players[from] !== player) {
      this.save({ players: { ...players, [from]: player } });
      void this.read();
    }
    if (ask && this.deps.reachable().includes(from)) await this.sendMine(false, [from]);
  }

  private async sendMine(ask: boolean, to: AgentPubKeyB64[]) {
    const { show } = this.now.settings;
    const claim = show ? await this.myClaim() : undefined;
    // Without a claim, the others would take it that I do not show my career.
    if (show && !claim) return;
    const message: CareerMessage = { type: 'career', claim, ask };
    await this.deps.send(JSON.stringify(message), to);
  }

  private async myClaim(): Promise<CareerClaim | undefined> {
    const owner = this.deps.lobbyKey();
    const { connection } = this;
    if (!owner || !connection) return undefined;
    if (this.claim?.owner !== owner) {
      const claim = { player: connection.myKey, proof: await connection.sign(owner) };
      this.claim = { owner, claim };
    }
    return this.claim.claim;
  }
}
