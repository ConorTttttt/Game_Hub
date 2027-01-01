import type { ActionHashB64, AgentPubKeyB64 } from '@holochain/client';
import { get, writable, type Readable } from '@holochain-open-dev/stores';
import type { ClanMember } from './clan-store.js';

export const MAX_MESSAGE_LENGTH = 500;
const MAX_SHOWN = 200;
const SHOWN_FOR_MS = 30 * 24 * 60 * 60_000;
/** After this long, a message that only came directly is no longer expected in the network. */
const EXPECTED_FOR_MS = 10 * 60_000;

export type ChatMessage = {
  hash: ActionHashB64;
  at: number;
  text: string;
  nickname: string;
  lobbyKey: AgentPubKeyB64;
  mine: boolean;
  /** Written before the clan moved to the network that it is in now. */
  earlier: boolean;
};

export type ChatSettings = {
  /** Newer messages are unread. */
  seenAt: number;
  /** What was said in the networks that the clan moved out of. */
  earlier: ChatMessage[];
};

export const NO_CHAT: ChatSettings = { seenAt: 0, earlier: [] };

/** A message as its author wrote it. `nickname` and `lobbyKey` are only what they claim. */
export type WrittenMessage = {
  hash: ActionHashB64;
  /** The author's key in the clan, which the network vouches for. */
  author: AgentPubKeyB64;
  at: number;
  text: string;
  nickname: string;
  lobbyKey: AgentPubKeyB64;
};

export type ChatNews =
  | { type: 'said'; message: WrittenMessage }
  | { type: 'takenBack'; hash: ActionHashB64; author: AgentPubKeyB64 };

export interface ChatConnection {
  /** What is in the chat now. `known` are messages that need not be read again. */
  messages(
    known: ReadonlyMap<ActionHashB64, WrittenMessage>,
  ): Promise<Map<ActionHashB64, WrittenMessage>>;
  /** Keeps the message in the clan, and sends it directly to those members who are here. */
  say(
    text: string,
    nickname: string,
    lobbyKey: AgentPubKeyB64,
    to: AgentPubKeyB64[],
  ): Promise<WrittenMessage>;
  takeBack(hash: ActionHashB64, to: AgentPubKeyB64[]): Promise<void>;
}

export type ChatState = {
  /** Oldest first. */
  messages: ChatMessage[];
  unread: number;
};

export interface ChatDeps {
  /** Everybody in the clan, with me. */
  members(): ClanMember[];
  /** My key in the clan. */
  myKey(): AgentPubKeyB64 | undefined;
  isBlocked(lobbyKey: AgentPubKeyB64): boolean;
  /** Whether I look at this window. */
  isFocused(): boolean;
  load(): ChatSettings;
  save(settings: ChatSettings): void;
  /** The first message that I have not read. More of them say nothing new. */
  onUnread(message: ChatMessage): void;
}

/** The chat of my clan. It is kept in the clan's network, and read from this computer. */
export class ClanChat {
  private readonly _state = writable<ChatState>({ messages: [], unread: 0 });
  readonly state: Readable<ChatState> = this._state;

  private connection: ChatConnection | undefined;
  private stored = new Map<ActionHashB64, WrittenMessage>();
  /** Came directly, or is by me, and the network has not shown it yet. */
  private direct = new Map<ActionHashB64, { message: WrittenMessage; since: number }>();
  private takenBack = new Set<ActionHashB64>();
  private open = false;

  constructor(private readonly deps: ChatDeps) {}

  connect(connection: ChatConnection | undefined) {
    this.connection = connection;
    this.stored = new Map();
    this.direct = new Map();
    this.takenBack = new Set();
    this.show();
  }

  /** Call before the clan moves to another network, where nobody finds these messages. */
  carryOver() {
    const earlier = get(this._state).messages.map((m) => ({ ...m, earlier: true }));
    this.deps.save({ ...this.deps.load(), earlier });
  }

  /** Begins without messages, for another clan. Whatever was said there before I read later. */
  clear() {
    this.deps.save({ seenAt: Date.now(), earlier: [] });
    this.show();
  }

  /** Says whether the chat is on the screen. */
  setOpen(open: boolean) {
    this.open = open;
    this.look();
  }

  /** What is on the screen counts as read once I look at the window. */
  look() {
    const { messages, unread } = get(this._state);
    if (!this.open || unread === 0 || !this.deps.isFocused()) return;
    // The clock of an author may be ahead of mine.
    const seenAt = Math.max(Date.now(), ...messages.map((m) => m.at));
    this.deps.save({ ...this.deps.load(), seenAt });
    this.show();
  }

  async say(text: string) {
    const { connection } = this;
    const myKey = this.deps.myKey();
    const me = this.deps.members().find((m) => m.agent === myKey);
    const clean = text.trim();
    if (!connection || !me) throw new Error('Not in a clan.');
    if (!clean || [...clean].length > MAX_MESSAGE_LENGTH) throw new Error('Too long or empty.');
    const message = await connection.say(clean, me.nickname, me.lobbyKey, this.others());
    if (this.connection !== connection) return;
    this.keepDirect(message);
  }

  /** Removes one of my messages for everybody. */
  async takeBack(hash: ActionHashB64) {
    const { connection } = this;
    if (!connection) throw new Error('Not in a clan.');
    await connection.takeBack(hash, this.others());
    if (this.connection !== connection) return;
    this.takenBack.add(hash);
    this.show();
  }

  receive(news: ChatNews) {
    if (news.type === 'said') return this.keepDirect(news.message);
    const { hash, author } = news;
    const known = this.stored.get(hash) ?? this.direct.get(hash)?.message;
    if (known?.author !== author) return;
    this.takenBack.add(hash);
    this.show();
  }

  async refresh() {
    const { connection } = this;
    if (!connection) return;
    const stored = await connection.messages(this.stored);
    if (this.connection !== connection) return;
    this.stored = stored;
    const now = Date.now();
    for (const [hash, { since }] of this.direct) {
      if (stored.has(hash) || now - since > EXPECTED_FOR_MS) this.direct.delete(hash);
    }
    this.show();
  }

  private keepDirect(message: WrittenMessage) {
    if (!this.stored.has(message.hash)) {
      this.direct.set(message.hash, { message, since: Date.now() });
    }
    this.show();
  }

  private others(): AgentPubKeyB64[] {
    const myKey = this.deps.myKey();
    return this.deps
      .members()
      .map((m) => m.agent)
      .filter((agent) => agent !== myKey);
  }

  private show() {
    const { seenAt, earlier } = this.deps.load();
    const now = Date.now();
    const members = new Map(this.deps.members().map((m) => [m.agent, m]));
    const myKey = this.deps.myKey();
    const written = [
      ...[...this.direct.values()].map((d) => d.message).filter((m) => !this.stored.has(m.hash)),
      ...this.stored.values(),
    ].filter((m) => !this.takenBack.has(m.hash));
    const messages = [
      ...earlier,
      ...written.map(({ hash, author, at, text, nickname, lobbyKey }): ChatMessage => {
        // The list of members is checked by the network, what an author claims is not.
        const who = members.get(author) ?? { nickname, lobbyKey };
        return {
          ...{ hash, at, text, nickname: who.nickname, lobbyKey: who.lobbyKey },
          ...{ mine: author === myKey, earlier: false },
        };
      }),
    ]
      .filter((m) => now - m.at < SHOWN_FOR_MS)
      .sort((a, b) => a.at - b.at)
      .slice(-MAX_SHOWN);
    const isNew = (m: ChatMessage) => !m.mine && m.at > seenAt && !this.deps.isBlocked(m.lobbyKey);
    const fresh = messages.filter(isNew);
    const before = get(this._state).unread;
    this._state.set({ messages, unread: fresh.length });
    this.look();
    const { unread } = get(this._state);
    if (before === 0 && unread > 0) this.deps.onUnread(fresh[fresh.length - 1]);
  }
}
