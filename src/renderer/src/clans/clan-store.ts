import type { AgentPubKeyB64, InstalledAppId } from '@holochain/client';
import { get, writable, type Readable } from '@holochain-open-dev/stores';
import { cleanNickname } from '../lobby/messages.js';
import { ClanChat, NO_CHAT } from './clan-chat.js';
import type { ChatConnection, ChatMessage, ChatNews, ChatSettings } from './clan-chat.js';
import {
  isTag,
  MAX_ABOUT,
  parseClanMessage,
  type ClanKeys,
  type ClanMessage,
} from './clan-messages.js';

const TICK_MS = 5_000;
const REFRESH_EVERY_MS = 10_000;
const ASK_EVERY_MS = 20_000;
/** After this long, an invitation says little about whether I am still waiting. */
const INVITE_FOR_MS = 10 * 60_000;
/** How long whoever invited me may take to let me in. */
const WELCOME_WITHIN_MS = 60_000;
const DAY_MS = 24 * 60 * 60_000;
/** So that members who come back within this time still learn what became of the clan. */
const KEEP_GIVEN_UP_FOR_MS = 14 * DAY_MS;
/** Long enough for the others to hear that I left. */
const KEEP_LEFT_FOR_MS = DAY_MS;
export const MAX_MEMBERS = 50;
const MAX_INVITES = 10;

export type ClanRole = 'leader' | 'officer' | 'member';
export type ClanInfo = {
  name: string;
  tag: string;
  about: string;
  /** `moved`: the leader gave this network up for a new one. */
  status: 'open' | 'moved' | 'disbanded';
};
export type ClanMember = {
  /** Their key in the clan. */
  agent: AgentPubKeyB64;
  lobbyKey: AgentPubKeyB64;
  nickname: string;
  role: ClanRole;
};
export type ClanView = {
  leader: AgentPubKeyB64;
  /** Undefined until it has arrived here. */
  info: ClanInfo | undefined;
  members: ClanMember[];
};

/** A clan's network, seen by one member. Everything is read from this computer. */
export interface ClanConnection extends ChatConnection {
  clan(): Promise<ClanView>;
  setInfo(info: ClanInfo): Promise<void>;
  introduceMyself(nickname: string, lobbyKey: AgentPubKeyB64): Promise<void>;
  leave(): Promise<void>;
  appoint(member: AgentPubKeyB64): Promise<void>;
  /** Signs an admission, in base64. */
  admit(member: AgentPubKeyB64, lobbyKey: AgentPubKeyB64): Promise<string>;
}

/** A member who has not come along to the clan's new network yet. */
export type Straggler = { lobbyKey: AgentPubKeyB64; nickname: string; officer: boolean };

export type ClanSettings = {
  /** My clan. Without the admission, which only counts once. */
  mine: { appId: InstalledAppId; seed: string; member: AgentPubKeyB64 } | undefined;
  /** Whether players outside the clan see its tag in front of my nickname. */
  showTag: boolean;
  /** Only the leader has some. */
  stragglers: Straggler[];
  /** Networks that I am done with, kept so that others hear why. */
  old: { appId: InstalledAppId; until: number }[];
  chat: ChatSettings;
};

export const NO_CLAN: ClanSettings = {
  mine: undefined,
  showTag: false,
  stragglers: [],
  old: [],
  chat: NO_CHAT,
};

export type ClanInvite = {
  id: string;
  from: AgentPubKeyB64;
  nickname: string;
  name: string;
  tag: string;
  status: 'open' | 'joining' | 'failed';
};

export type SentClanInvite = {
  id: string;
  to: AgentPubKeyB64;
  nickname: string;
  status: 'waiting' | 'joining' | 'declined';
};

export type ClanState = {
  settings: ClanSettings;
  /** Undefined without a clan, and until it was read for the first time. */
  clan: ClanView | undefined;
  /** What I am waiting for. */
  busy: 'creating' | 'joining' | 'moving' | undefined;
  invites: ClanInvite[];
  sent: SentClanInvite[];
};

export type ClanNews = 'joined' | 'moved' | 'removed' | 'disbanded';

export interface ClanDeps {
  /** My key in the lobby, while I am there. */
  lobbyKey(): AgentPubKeyB64 | undefined;
  nickname(): string;
  /** The name of a friend, if both of us agreed to be friends. */
  friendName(agent: AgentPubKeyB64): string | undefined;
  online(): AgentPubKeyB64[];
  send(content: string, to: AgentPubKeyB64[]): Promise<void>;
  newKey(): Promise<AgentPubKeyB64>;
  newSeed(): Promise<string>;
  install(keys: ClanKeys): Promise<InstalledAppId>;
  uninstall(appId: InstalledAppId): Promise<void>;
  connect(appId: InstalledAppId, onChat: (news: ChatNews) => void): ClanConnection;
  isBlocked(lobbyKey: AgentPubKeyB64): boolean;
  isFocused(): boolean;
  loadSettings(): ClanSettings;
  saveSettings(settings: ClanSettings): void;
  onInvite(invite: ClanInvite): void;
  onNews(news: ClanNews, clan: string): void;
  onUnread(message: ChatMessage): void;
}

type Sent = SentClanInvite & {
  at: number;
  askedAt: number;
  moved: boolean;
  officer: boolean;
  /** The key that I let in, and the answer to repeat if it got lost. */
  given?: { key: AgentPubKeyB64; welcome: Extract<ClanMessage, { type: 'clan-welcome' }> };
};
type Received = ClanInvite & { moved: boolean; at: number };
type Joining = { invite: Received; key: AgentPubKeyB64; since: number; installing: boolean };

/**
 * My clan. It is a Holochain network of its own that only its members can enter. Holochain
 * cannot take back what somebody already has, so to remove a member the leader makes a new
 * network and lets everybody else into it.
 */
export class ClanStore {
  private readonly _state = writable<ClanState>({
    settings: NO_CLAN,
    clan: undefined,
    busy: undefined,
    invites: [],
    sent: [],
  });
  readonly state: Readable<ClanState> = this._state;

  readonly chat: ClanChat;

  private connection: ClanConnection | undefined;
  private received: Received[] = [];
  private sent: Sent[] = [];
  private joining: Joining | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;
  private refreshedAt = 0;

  constructor(private readonly deps: ClanDeps) {
    this.patch({ settings: deps.loadSettings() });
    this.chat = new ClanChat({
      members: () => this.now.clan?.members ?? [],
      myKey: () => this.settings.mine?.member,
      isBlocked: (lobbyKey) => deps.isBlocked(lobbyKey),
      isFocused: () => deps.isFocused(),
      load: () => this.settings.chat,
      save: (chat) => this.save({ chat }),
      onUnread: (message) => deps.onUnread(message),
    });
    this.connect();
  }

  private get now(): ClanState {
    return get(this._state);
  }

  private get settings(): ClanSettings {
    return this.now.settings;
  }

  private patch(change: Partial<ClanState>) {
    this._state.update((state) => ({ ...state, ...change }));
  }

  private save(change: Partial<ClanSettings>) {
    const settings = { ...this.settings, ...change };
    this.deps.saveSettings(settings);
    this.patch({ settings });
  }

  private connect() {
    const { mine } = this.settings;
    this.connection = mine && this.open(mine.appId);
    this.chat.connect(this.connection);
  }

  private open(appId: InstalledAppId): ClanConnection {
    const connection: ClanConnection = this.deps.connect(appId, (news) => {
      if (this.connection === connection) this.chat.receive(news);
    });
    return connection;
  }

  /** Reads the clan now and then, and repeats what may have got lost. */
  start() {
    if (this.timer) return;
    const run = () => this.tick().catch((e) => console.warn('[clan]', e));
    this.timer = setInterval(run, TICK_MS);
    void run();
  }

  stop() {
    clearInterval(this.timer);
    this.timer = undefined;
  }

  /** How I stand in my clan. */
  me(): ClanMember | undefined {
    return this.now.clan?.members.find((m) => m.agent === this.settings.mine?.member);
  }

  /** The keys of the other members in the lobby. */
  mates(): AgentPubKeyB64[] {
    const mine = this.settings.mine?.member;
    return (this.now.clan?.members ?? []).filter((m) => m.agent !== mine).map((m) => m.lobbyKey);
  }

  /** The tag to show to everybody, if I want that. */
  tag(): string | undefined {
    return this.settings.showTag ? this.now.clan?.info?.tag : undefined;
  }

  setShowTag(showTag: boolean) {
    this.save({ showTag });
  }

  async create(name: string, tag: string, about: string) {
    const info = checkedInfo(name, tag, about);
    if (this.settings.mine) throw new Error('Leave your clan first.');
    await this.during('creating', async () => {
      await this.found(info);
      // A clan starts without anything that is left of the one before.
      this.save({ stragglers: [], showTag: false });
    });
  }

  async setInfo(name: string, tag: string, about: string) {
    this.checkLeader();
    await this.connected().setInfo(checkedInfo(name, tag, about));
    await this.refresh();
  }

  async appoint(member: AgentPubKeyB64) {
    this.checkLeader();
    await this.connected().appoint(member);
    await this.refresh();
  }

  /** Takes a member out. The clan moves, so that they see nothing that happens from now on. */
  async remove(member: AgentPubKeyB64) {
    const { lobbyKey } = this.member(member);
    await this.move((s) => (s.lobbyKey === lobbyKey ? undefined : s));
  }

  /** Forgets a member who has not come along to the new network. */
  removeStraggler(lobbyKey: AgentPubKeyB64) {
    this.checkLeader();
    this.sent = this.sent.filter((s) => s.to !== lobbyKey);
    this.save({ stragglers: this.settings.stragglers.filter((s) => s.lobbyKey !== lobbyKey) });
    this.show();
  }

  /** An officer keeps the signature that lets them admit others, so this moves the clan too. */
  async demote(member: AgentPubKeyB64) {
    const { lobbyKey } = this.member(member);
    await this.move((s) => (s.lobbyKey === lobbyKey ? { ...s, officer: false } : s));
  }

  async leave() {
    if (this.me()?.role === 'leader') throw new Error('The leader can only disband the clan.');
    const { mine } = this.settings;
    if (!mine) return;
    await this.connected().leave();
    this.giveUp(KEEP_LEFT_FOR_MS);
  }

  async disband() {
    this.checkLeader();
    await this.connected().setInfo({ ...this.now.clan!.info!, status: 'disbanded' });
    this.giveUp(KEEP_GIVEN_UP_FOR_MS);
  }

  /** Invites a friend. They only get into the network once they agree. */
  async invite(to: AgentPubKeyB64) {
    const nickname = this.deps.friendName(to);
    if (!nickname) throw new Error('Only friends can be invited.');
    if (!this.mayAdmit()) throw new Error('Only the leader and officers invite.');
    if (this.mates().includes(to)) throw new Error('They are in the clan already.');
    const { clan, settings } = this.now;
    const expected = clan!.members.length + settings.stragglers.length;
    if (expected + this.sent.filter((s) => !s.moved).length >= MAX_MEMBERS) {
      throw new Error('The clan is full.');
    }
    await this.askInto(to, nickname, false, false);
  }

  /** Agrees to an invitation. */
  async accept(id: string) {
    const invite = this.received.find((i) => i.id === id);
    if (!invite || this.joining) return;
    if (this.settings.mine && !invite.moved) throw new Error('Leave your clan first.');
    invite.status = 'joining';
    const joining = { invite, key: '', since: Date.now(), installing: false };
    this.joining = joining;
    this.show();
    try {
      joining.key = await this.deps.newKey();
      await this.sayYes(joining);
    } catch (e) {
      this.joinFailed(joining);
      throw e;
    }
  }

  async decline(id: string) {
    const invite = this.received.find((i) => i.id === id);
    if (!invite) return;
    this.received = this.received.filter((i) => i !== invite);
    this.show();
    await this.send({ type: 'clan-no', id }, invite.from);
  }

  /** Returns whether the message was about clans. */
  receive(from: AgentPubKeyB64, content: string): boolean {
    const message = parseClanMessage(content);
    if (!message) return false;
    this.handle(from, message).catch((e) => console.warn('[clan] A message failed', e));
    return true;
  }

  private async handle(from: AgentPubKeyB64, message: ClanMessage) {
    switch (message.type) {
      case 'clan-ask':
        return this.receiveAsk(from, message);
      case 'clan-yes':
        return this.receiveYes(from, message.id, message.key);
      case 'clan-no': {
        const sent = this.sent.find((s) => s.id === message.id && s.to === from);
        if (sent && !sent.given) sent.status = 'declined';
        return this.show();
      }
      case 'clan-gone': {
        const { joining } = this;
        if (joining?.invite.id === message.id && joining.invite.from === from) {
          if (!joining.installing) this.joinFailed(joining);
        }
        return;
      }
      case 'clan-welcome':
        return this.receiveWelcome(from, message);
      case 'clan-where':
        return this.receiveWhere(from, message.clan);
      case 'clan-out':
        if (this.isMyLeader(from) && this.now.clan?.leader === message.clan) this.lost('removed');
    }
  }

  /** Only the leader's key in the lobby can move me or put me out. */
  private isMyLeader(lobbyKey: AgentPubKeyB64): boolean {
    const { clan } = this.now;
    const leader = clan?.members.find((m) => m.agent === clan.leader);
    return !!leader && leader.lobbyKey === lobbyKey && this.me()?.role !== 'leader';
  }

  private async receiveAsk(
    from: AgentPubKeyB64,
    { id, name, tag, moved }: Extract<ClanMessage, { type: 'clan-ask' }>,
  ) {
    const known = this.received.find((i) => i.id === id);
    if (known) {
      if (known.from === from) known.at = Date.now();
      return;
    }
    if (moved) {
      // I am a member already, so I follow my leader without being asked.
      if (!this.isMyLeader(from) || this.now.clan?.info?.status !== 'moved' || this.joining) return;
      const nickname = this.now.clan.members.find((m) => m.lobbyKey === from)!.nickname;
      this.keep({ id, from, nickname, name, tag, moved, status: 'open', at: Date.now() });
      return this.accept(id);
    }
    const nickname = this.deps.friendName(from);
    if (!nickname || this.mates().includes(from)) return;
    const invite: Received = {
      ...{ id, from, nickname, name, tag, moved },
      status: 'open',
      at: Date.now(),
    };
    this.keep(invite);
    this.deps.onInvite(invite);
  }

  /** A new invitation takes the place of the one before from the same player. */
  private keep(invite: Received) {
    const others = this.received.filter((i) => i.from !== invite.from || i.status === 'joining');
    this.received = [...others, invite].slice(-MAX_INVITES);
    this.show();
  }

  private async receiveYes(from: AgentPubKeyB64, id: string, key: AgentPubKeyB64) {
    const sent = this.sent.find((s) => s.id === id && s.to === from);
    const { mine } = this.settings;
    if (!sent || !mine || !this.mayAdmit()) return this.send({ type: 'clan-gone', id }, from);
    // They make another key when they try again after a failure.
    if (sent.given?.key !== key) {
      const connection = this.connected();
      const admission = await connection.admit(key, from);
      // While this was signed, the clan may have moved, or the same answer came twice.
      if (this.connection !== connection || !this.sent.includes(sent)) return;
      const { seed } = mine;
      const { leader } = this.now.clan!;
      if (sent.officer) await connection.appoint(key);
      sent.given = { key, welcome: { type: 'clan-welcome', id, seed, leader, admission } };
      sent.status = 'joining';
      this.show();
    }
    await this.send(sent.given!.welcome, from);
  }

  private async receiveWelcome(
    from: AgentPubKeyB64,
    { id, seed, leader, admission }: Extract<ClanMessage, { type: 'clan-welcome' }>,
  ) {
    const { joining } = this;
    if (!joining || joining.installing) return;
    if (joining.invite.id !== id || joining.invite.from !== from) return;
    joining.installing = true;
    const before = this.settings.mine;
    try {
      const member = joining.key;
      const appId = await this.deps.install({ networkSeed: seed, leader, member, admission });
      if (before) this.chat.carryOver();
      else this.chat.clear();
      this.save({ mine: { appId, seed, member }, stragglers: [] });
      this.connect();
      this.received = this.received.filter((i) => i !== joining.invite);
      this.joining = undefined;
      this.sent = [];
      this.patch({ clan: undefined });
      this.show();
      if (before) await this.uninstall(before.appId);
      this.deps.onNews(joining.invite.moved ? 'moved' : 'joined', joining.invite.name);
      await this.refresh();
    } catch (e) {
      if (this.joining === joining) this.joinFailed(joining);
      throw e;
    }
  }

  private async receiveWhere(from: AgentPubKeyB64, clan: AgentPubKeyB64) {
    const { clan: mine, settings } = this.now;
    if (!mine || this.me()?.role !== 'leader' || this.now.busy || clan === mine.leader) return;
    const straggler = settings.stragglers.find((s) => s.lobbyKey === from);
    if (straggler) {
      if (this.sent.some((s) => s.to === from)) return;
      return this.askInto(from, straggler.nickname, true, straggler.officer);
    }
    // They are in the new network already, and only this question took longer.
    if (this.mates().includes(from)) return;
    await this.send({ type: 'clan-out', clan }, from);
  }

  private async askInto(to: AgentPubKeyB64, nickname: string, moved: boolean, officer: boolean) {
    const at = Date.now();
    const sent: Sent = {
      ...{ id: crypto.randomUUID(), to, nickname, moved, officer, at, askedAt: 0 },
      status: 'waiting',
    };
    this.sent = [...this.sent.filter((s) => s.to !== to), sent];
    this.show();
    await this.ask(sent);
  }

  private async ask(sent: Sent) {
    const info = this.now.clan?.info;
    if (!info) return;
    sent.askedAt = Date.now();
    const { id, to, moved } = sent;
    await this.send({ type: 'clan-ask', id, name: info.name, tag: info.tag, moved }, to);
  }

  /** Makes a network with me as its leader. */
  private async found(info: ClanInfo) {
    const lobbyKey = this.deps.lobbyKey();
    if (!lobbyKey) throw new Error('Go into the lobby first.');
    const [member, seed] = await Promise.all([this.deps.newKey(), this.deps.newSeed()]);
    const keys = { networkSeed: seed, leader: member, member, admission: undefined };
    const appId = await this.deps.install(keys);
    try {
      const connection = this.open(appId);
      await connection.setInfo(info);
      await connection.introduceMyself(this.deps.nickname(), lobbyKey);
    } catch (e) {
      await this.uninstall(appId);
      throw e;
    }
    if (this.settings.mine) this.chat.carryOver();
    else this.chat.clear();
    this.save({ mine: { appId, seed, member } });
    this.connect();
    this.sent = [];
    await this.refresh();
  }

  /** Goes on in a new network with those members whom `keep` returns. */
  private async move(keep: (member: Straggler) => Straggler | undefined) {
    this.checkLeader();
    const { clan, settings } = this.now;
    const { mine } = settings;
    const before = this.connected();
    const info = clan!.info!;
    await this.during('moving', async () => {
      const members = clan!.members
        .filter((m) => m.agent !== mine!.member)
        .map((m) => ({
          lobbyKey: m.lobbyKey,
          nickname: m.nickname,
          officer: m.role === 'officer',
        }));
      const stragglers = [...members, ...settings.stragglers]
        .map(keep)
        .filter((s): s is Straggler => !!s);
      await this.found(info);
      // The old network only learns that it is over, not where the clan went.
      this.save({
        stragglers,
        old: [
          ...this.settings.old,
          { appId: mine!.appId, until: Date.now() + KEEP_GIVEN_UP_FOR_MS },
        ],
      });
      await before.setInfo({ ...info, status: 'moved' });
    });
  }

  private async during(busy: NonNullable<ClanState['busy']>, task: () => Promise<void>) {
    if (this.now.busy || this.joining) throw new Error('Something else is still going on.');
    this.patch({ busy });
    try {
      await task();
    } finally {
      this.patch({ busy: undefined });
    }
  }

  private giveUp(keepFor: number) {
    const { mine, old } = this.settings;
    if (!mine) return;
    this.forget([...old, { appId: mine.appId, until: Date.now() + keepFor }]);
  }

  private forget(old: ClanSettings['old']) {
    this.save({ mine: undefined, stragglers: [], showTag: false, old });
    this.connection = undefined;
    this.chat.connect(undefined);
    this.chat.clear();
    this.sent = [];
    this.patch({ clan: undefined });
    this.show();
  }

  /** The clan goes on without me, or not at all. */
  private lost(news: ClanNews) {
    const { mine, old } = this.settings;
    const name = this.now.clan?.info?.name ?? '';
    this.forget(old);
    if (mine) void this.uninstall(mine.appId);
    this.deps.onNews(news, name);
  }

  private async uninstall(appId: InstalledAppId) {
    await this.deps
      .uninstall(appId)
      .catch((e) => console.warn('[clan] An old network could not be removed', e));
  }

  private joinFailed(joining: Joining) {
    joining.invite.status = 'failed';
    this.joining = undefined;
    // The leader asks me again, with a new invitation.
    if (joining.invite.moved) this.received = this.received.filter((i) => i !== joining.invite);
    this.show();
  }

  async refresh() {
    const { connection } = this;
    if (!connection) return;
    const clan = await this.read(connection);
    if (!clan) return;
    if (clan.info?.status === 'disbanded') return this.lost('disbanded');
    const here = new Set(clan.members.map((m) => m.lobbyKey));
    this.sent = this.sent.filter((s) => !here.has(s.to));
    const { stragglers } = this.settings;
    if (stragglers.some((s) => here.has(s.lobbyKey))) {
      this.save({ stragglers: stragglers.filter((s) => !here.has(s.lobbyKey)) });
    }
    this.show();
    await this.chat.refresh();
    if (this.connection !== connection) return;
    await this.keepIntroduced(connection, clan);
  }

  /** Undefined if I am no longer in this clan by the time it was read. */
  private async read(connection: ClanConnection): Promise<ClanView | undefined> {
    const { members, ...clan } = await connection.clan();
    if (this.connection !== connection) return undefined;
    this.refreshedAt = Date.now();
    const view = { ...clan, members: withoutDoubles(members) };
    this.patch({ clan: view });
    return view;
  }

  /** Puts me on the list if that failed before, or under the nickname that I have now. */
  private async keepIntroduced(connection: ClanConnection, clan: ClanView) {
    const lobbyKey = this.deps.lobbyKey();
    const nickname = cleanNickname(this.deps.nickname());
    if (!lobbyKey || !nickname || clan.info?.status === 'moved') return;
    if (this.me()?.nickname === nickname) return;
    await connection.introduceMyself(nickname, lobbyKey);
    await this.read(connection);
  }

  private async tick() {
    const now = Date.now();
    if (now - this.refreshedAt >= REFRESH_EVERY_MS) await this.refresh();
    await this.dropOld(now);
    const { joining } = this;
    if (joining && !joining.installing) {
      if (now - joining.since > WELCOME_WITHIN_MS) this.joinFailed(joining);
      else if (joining.key) await this.sayYes(joining);
    }
    this.received = this.received.filter(
      (i) => i === joining?.invite || now - i.at < INVITE_FOR_MS,
    );
    // A member who comes along to a new network asks for an invitation again if this one fails.
    this.sent = this.sent.filter(
      (s) => now - s.at < (s.moved ? 2 * WELCOME_WITHIN_MS : INVITE_FOR_MS),
    );
    this.show();
    if (!this.deps.lobbyKey()) return;
    const due = this.sent.filter((s) => s.status === 'waiting' && now - s.askedAt >= ASK_EVERY_MS);
    await Promise.all(due.map((s) => this.ask(s)));
    await this.askWhere();
  }

  /** My leader gave this network up, so I ask them for the new one. */
  private async askWhere() {
    const { clan } = this.now;
    if (clan?.info?.status !== 'moved' || this.joining || this.now.busy) return;
    const leader = clan.members.find((m) => m.agent === clan.leader);
    if (!leader || !this.deps.online().includes(leader.lobbyKey)) return;
    await this.send({ type: 'clan-where', clan: clan.leader }, leader.lobbyKey);
  }

  private async dropOld(now: number) {
    const { old } = this.settings;
    const due = old.filter((o) => o.until <= now);
    if (due.length === 0) return;
    this.save({ old: old.filter((o) => o.until > now) });
    for (const { appId } of due) await this.uninstall(appId);
  }

  private sayYes({ invite, key }: Joining) {
    return this.send({ type: 'clan-yes', id: invite.id, key }, invite.from);
  }

  private send(message: ClanMessage, to: AgentPubKeyB64): Promise<void> {
    // A lost message is repeated.
    return this.deps
      .send(JSON.stringify(message), [to])
      .catch((e) => console.warn('[clan] A message could not be sent', e));
  }

  private mayAdmit(): boolean {
    const role = this.me()?.role;
    const { clan, busy } = this.now;
    return !busy && clan?.info?.status === 'open' && (role === 'leader' || role === 'officer');
  }

  private checkLeader() {
    if (this.me()?.role !== 'leader' || !this.now.clan?.info) {
      throw new Error('Only the leader can do this.');
    }
  }

  private member(agent: AgentPubKeyB64): ClanMember {
    const member = this.now.clan?.members.find((m) => m.agent === agent);
    if (!member || member.role === 'leader') throw new Error('This is not another member.');
    return member;
  }

  private connected(): ClanConnection {
    if (!this.connection) throw new Error('Not in a clan.');
    return this.connection;
  }

  private show() {
    this.patch({
      invites: this.received
        .filter((i) => !i.moved)
        .map(({ id, from, nickname, name, tag, status }) => ({
          ...{ id, from, nickname, name, tag, status },
        })),
      sent: this.sent
        .filter((s) => !s.moved)
        .map(({ id, to, nickname, status }) => ({ id, to, nickname, status })),
      busy: this.now.busy === 'joining' || !this.now.busy ? this.joiningNow() : this.now.busy,
    });
  }

  private joiningNow(): 'joining' | undefined {
    return this.joining ? 'joining' : undefined;
  }
}

function checkedInfo(name: string, tag: string, about: string): ClanInfo {
  const cleanName = cleanNickname(name);
  if (!cleanName || !isTag(tag)) throw new Error('A clan needs a name and a tag.');
  return { name: cleanName, tag, about: about.trim().slice(0, MAX_ABOUT), status: 'open' };
}

/** Somebody who left and came back has two keys in the clan. The list has the newest first. */
function withoutDoubles(members: ClanMember[]): ClanMember[] {
  const rank = { leader: 0, officer: 1, member: 2 };
  return members
    .filter((m, i) => members.findIndex((other) => other.lobbyKey === m.lobbyKey) === i)
    .sort(
      (a, b) =>
        rank[a.role] - rank[b.role] ||
        a.nickname.localeCompare(b.nickname, undefined, { sensitivity: 'base' }) ||
        a.agent.localeCompare(b.agent),
    );
}
