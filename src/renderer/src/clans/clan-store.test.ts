import { get } from '@holochain-open-dev/stores';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatNews, WrittenMessage } from './clan-chat.js';
import {
  ClanStore,
  NO_CLAN,
  type ClanConnection,
  type ClanDeps,
  type ClanInfo,
  type ClanMember,
  type ClanSettings,
} from './clan-store.js';

/** A key that shows whose it is. */
const key = (name: string, count = 0) => `uhCAk${`${name}${count}`.padEnd(48, '_')}`;

type Network = {
  leader: string;
  info?: ClanInfo;
  members: Omit<ClanMember, 'role'>[];
  officers: Set<string>;
  messages: WrittenMessage[];
  /** Members who are here, and hear messages directly. */
  listeners: Map<string, (news: ChatNews) => void>;
};

/** Lobby and clan networks in memory. A clan only lets in keys that were admitted. */
class World {
  readonly networks = new Map<string, Network>();
  readonly players = new Map<string, ClanStore>();
  readonly offline = new Set<string>();
  readonly sent: { from: string; to: string; content: string }[] = [];
  private count = 0;

  player(name: string, friends: string[], saved: Partial<ClanSettings> = {}) {
    const me = key(name);
    const blocked = new Set<string>();
    let settings: ClanSettings = { ...NO_CLAN, ...saved };
    /** The networks on this computer, by app. */
    const apps = new Map<string, { seed: string; member: string }>();
    const connect = (appId: string, onChat: (news: ChatNews) => void): ClanConnection => {
      const { seed, member } = apps.get(appId)!;
      const network = this.networks.get(seed)!;
      network.listeners.set(member, onChat);
      const tell = (to: string[], news: ChatNews) => {
        for (const agent of to) network.listeners.get(agent)?.(news);
      };
      return {
        messages: async () => new Map(network.messages.map((m) => [m.hash, m])),
        say: async (text, nickname, lobbyKey, to) => {
          const hash = `message-${++this.count}`;
          const message = { hash, author: member, at: Date.now(), text, nickname, lobbyKey };
          network.messages.push(message);
          tell(to, { type: 'said', message });
          return message;
        },
        takeBack: async (hash, to) => {
          network.messages = network.messages.filter((m) => m.hash !== hash);
          tell(to, { type: 'takenBack', hash, author: member });
        },
        clan: async () => ({
          leader: network.leader,
          info: network.info,
          members: network.members.map((m) => ({
            ...m,
            role:
              m.agent === network.leader
                ? 'leader'
                : network.officers.has(m.agent)
                  ? 'officer'
                  : 'member',
          })),
        }),
        setInfo: async (info) => {
          if (member !== network.leader) throw new Error('only the leader');
          network.info = info;
        },
        introduceMyself: async (nickname, lobbyKey) => {
          const others = network.members.filter((m) => m.agent !== member);
          network.members = [{ agent: member, lobbyKey, nickname }, ...others];
        },
        leave: async () => {
          network.members = network.members.filter((m) => m.agent !== member);
        },
        appoint: async (officer) => void network.officers.add(officer),
        admit: async (agent) => btoa(`${seed} lets in ${agent}`),
      };
    };
    const deps: ClanDeps = {
      lobbyKey: () => (this.offline.has(me) ? undefined : me),
      nickname: () => name.toUpperCase(),
      friendName: (agent) => friends.find((f) => key(f) === agent)?.toUpperCase(),
      online: () => [...this.players.keys()].filter((p) => !this.offline.has(p)),
      send: async (content, to) => {
        for (const agent of to) {
          this.sent.push({ from: me, to: agent, content });
          if (!this.offline.has(agent)) this.players.get(agent)?.receive(me, content);
        }
      },
      newKey: async () => key(name, ++this.count),
      newSeed: async () => `seed-${++this.count}`,
      install: vi.fn(async ({ networkSeed: seed, leader, member, admission }) => {
        if (member === leader) {
          this.networks.set(seed, {
            leader,
            members: [],
            officers: new Set(),
            messages: [],
            listeners: new Map(),
          });
        } else if (admission !== btoa(`${seed} lets in ${member}`)) throw new Error('not admitted');
        apps.set(`clan#${member}`, { seed, member });
        return `clan#${member}`;
      }),
      uninstall: async (appId) => void apps.delete(appId),
      connect,
      loadSettings: () => settings,
      saveSettings: (s) => (settings = s),
      isBlocked: (agent) => blocked.has(agent),
      isFocused: () => true,
      onUnread: vi.fn(),
      onInvite: vi.fn(),
      onNews: vi.fn(),
    };
    const store = new ClanStore(deps);
    this.players.set(me, store);
    store.start();
    const state = () => get(store.state);
    const roster = () =>
      Object.fromEntries((state().clan?.members ?? []).map((m) => [m.nickname, m.role]));
    const find = (nickname: string) =>
      state().clan!.members.find((m) => m.nickname === nickname)!.agent;
    const chat = () =>
      get(store.chat.state).messages.map((m) => `${m.mine ? 'me' : m.nickname}: ${m.text}`);
    const unread = () => get(store.chat.state).unread;
    return { store, deps, apps, blocked, state, roster, find, chat, unread };
  }
}

const settle = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

describe('ClanStore', () => {
  let world: World;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    world = new World();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  type Player = ReturnType<World['player']>;

  async function bring(by: Player, name: string, who: Player) {
    await by.store.invite(key(name));
    await settle();
    await who.store.accept(who.state().invites[0].id);
    await settle(10_000);
  }

  /** Ada leads, Bo is an officer and Cy a member. */
  async function clan() {
    const [ada, bo, cy] = [
      world.player('ada', ['bo', 'cy']),
      world.player('bo', ['ada', 'dee']),
      world.player('cy', ['ada']),
    ];
    await ada.store.create(' Night  Owls ', 'OWL', 'Evenings');
    await bring(ada, 'bo', bo);
    await bring(ada, 'cy', cy);
    await ada.store.appoint(ada.find('BO'));
    await settle(10_000);
    return { ada, bo, cy };
  }

  it('lets friends in who agree, and shows all members to each other', async () => {
    const { ada, bo, cy } = await clan();
    for (const player of [ada, bo, cy]) {
      expect(player.roster()).toEqual({ ADA: 'leader', BO: 'officer', CY: 'member' });
      expect(player.state().clan?.info).toMatchObject({ name: 'Night Owls', tag: 'OWL' });
      expect(player.state()).toMatchObject({ sent: [], invites: [], busy: undefined });
    }
    expect(cy.store.mates().sort()).toEqual([key('ada'), key('bo')]);
    expect(cy.deps.onNews).toHaveBeenCalledWith('joined', 'Night Owls');
  });

  it('sends the way into the network to nobody who did not agree', async () => {
    const ada = world.player('ada', ['bo']);
    const bo = world.player('bo', ['ada']);
    await ada.store.create('Night Owls', 'OWL', '');
    await ada.store.invite(key('bo'));
    await settle();
    await bo.store.decline(bo.state().invites[0].id);
    await settle(60_000);
    expect(ada.state().sent).toMatchObject([{ nickname: 'BO', status: 'declined' }]);
    expect(world.sent.some(({ content }) => content.includes('seed-'))).toBe(false);
    // Somebody who guesses that there is an invitation gets nothing either.
    const { id } = ada.state().sent[0];
    ada.store.receive(key('eve'), JSON.stringify({ type: 'clan-yes', id, key: key('eve', 1) }));
    await settle();
    expect(world.sent.some(({ content }) => content.includes('seed-'))).toBe(false);
  });

  it('hears only friends, and lets only the leader and officers invite', async () => {
    const { cy, bo } = await clan();
    await expect(cy.store.invite(key('ada'))).rejects.toThrow();
    const dee = world.player('dee', []);
    await bo.store.invite(key('dee'));
    await settle();
    expect(dee.state().invites).toEqual([]);
  });

  it('lets an officer bring somebody in', async () => {
    const { ada, bo } = await clan();
    const dee = world.player('dee', ['bo']);
    await bring(bo, 'dee', dee);
    await settle(10_000);
    expect(ada.roster()).toMatchObject({ DEE: 'member' });
  });

  it('moves to a new network without the removed member, and the others follow', async () => {
    const { ada, bo, cy } = await clan();
    const before = ada.state().settings.mine!.seed;
    world.offline.add(key('bo'));
    await ada.store.remove(ada.find('CY'));
    await settle(30_000);
    const after = ada.state().settings.mine!.seed;
    expect(after).not.toBe(before);
    expect(cy.state().settings.mine).toBeUndefined();
    expect(cy.apps.size).toBe(0);
    expect(cy.deps.onNews).toHaveBeenLastCalledWith('removed', 'Night Owls');
    expect(ada.state().settings.stragglers).toEqual([
      { lobbyKey: key('bo'), nickname: 'BO', officer: true },
    ]);
    // Bo was away, comes back and follows without being asked, still an officer.
    world.offline.delete(key('bo'));
    await settle(30_000);
    expect(bo.state().settings.mine!.seed).toBe(after);
    expect(bo.deps.onInvite).toHaveBeenCalledOnce();
    expect(ada.roster()).toEqual({ ADA: 'leader', BO: 'officer' });
    expect(bo.roster()).toEqual({ ADA: 'leader', BO: 'officer' });
    expect(ada.state().settings.stragglers).toEqual([]);
    // The one who was removed never got the way into the new network.
    const toCy = world.sent.filter(({ to }) => to === key('cy'));
    expect(toCy.some(({ content }) => content.includes(after))).toBe(false);
  });

  it('takes the right to invite away from an officer', async () => {
    const { ada, bo } = await clan();
    await ada.store.demote(ada.find('BO'));
    await settle(40_000);
    expect(ada.roster()).toEqual({ ADA: 'leader', BO: 'member', CY: 'member' });
    await expect(bo.store.invite(key('dee'))).rejects.toThrow();
  });

  it('follows and obeys nobody but the leader', async () => {
    const { ada, bo, cy } = await clan();
    const { leader } = cy.state().clan!;
    const id = crypto.randomUUID();
    const ask = { type: 'clan-ask', id, name: 'Trap', tag: 'TRAP', moved: true };
    cy.store.receive(key('bo'), JSON.stringify(ask));
    // Not even the leader can pull members out of a clan that did not move.
    cy.store.receive(key('ada'), JSON.stringify(ask));
    cy.store.receive(key('bo'), JSON.stringify({ type: 'clan-out', clan: leader }));
    await settle(10_000);
    expect(cy.roster()).toMatchObject({ CY: 'member' });
    expect(cy.state().busy).toBeUndefined();
    await expect(bo.store.remove(bo.find('CY'))).rejects.toThrow();
    expect(ada.state().clan?.members).toHaveLength(3);
  });

  it('forgets a clan that is left or disbanded', async () => {
    const { ada, bo, cy } = await clan();
    await cy.store.leave();
    await settle(10_000);
    expect(ada.roster()).toEqual({ ADA: 'leader', BO: 'officer' });
    expect(cy.state().settings.mine).toBeUndefined();
    // Kept a little, so that the others hear of it.
    expect(cy.apps.size).toBe(1);
    await settle(25 * 60 * 60_000);
    expect(cy.apps.size).toBe(0);
    await expect(ada.store.leave()).rejects.toThrow();
    await ada.store.disband();
    await settle(10_000);
    expect(bo.state().settings.mine).toBeUndefined();
    expect(bo.deps.onNews).toHaveBeenLastCalledWith('disbanded', 'Night Owls');
  });

  it('can be joined at the second attempt', async () => {
    const ada = world.player('ada', ['bo']);
    const bo = world.player('bo', ['ada']);
    await ada.store.create('Night Owls', 'OWL', '');
    await ada.store.invite(key('bo'));
    await settle();
    vi.mocked(bo.deps.install).mockRejectedValueOnce(new Error('disk full'));
    const { id } = bo.state().invites[0];
    await bo.store.accept(id);
    await settle();
    expect(bo.state().invites).toMatchObject([{ status: 'failed' }]);
    await bo.store.accept(id);
    await settle(10_000);
    expect(ada.roster()).toEqual({ ADA: 'leader', BO: 'member' });
  });

  it('brings a message to all members, and counts it until it was looked at', async () => {
    const { ada, bo, cy } = await clan();
    cy.store.chat.setOpen(true);
    await ada.store.chat.say(' Up for 2v2? ');
    await ada.store.chat.say('Anyone?');
    expect(ada.chat()).toEqual(['me: Up for 2v2?', 'me: Anyone?']);
    expect(bo.chat()).toEqual(['ADA: Up for 2v2?', 'ADA: Anyone?']);
    expect([ada.unread(), bo.unread(), cy.unread()]).toEqual([0, 2, 0]);
    expect(bo.deps.onUnread).toHaveBeenCalledOnce();
    expect(cy.deps.onUnread).not.toHaveBeenCalled();
    bo.store.chat.setOpen(true);
    expect(bo.unread()).toBe(0);
    await settle(10_000);
    expect(bo.chat()).toHaveLength(2);
    await expect(ada.store.chat.say(' ')).rejects.toThrow();
    await expect(ada.store.chat.say('x'.repeat(501))).rejects.toThrow();
  });

  it('reads later what came while I was away, and says nothing about blocked players', async () => {
    const { ada, bo, cy } = await clan();
    const [network] = world.networks.values();
    network.listeners.clear();
    bo.blocked.add(key('ada'));
    await ada.store.chat.say('Up for 2v2?');
    expect(cy.chat()).toEqual([]);
    await settle(10_000);
    expect([cy.unread(), bo.unread()]).toEqual([1, 0]);
    expect(cy.chat()).toEqual(['ADA: Up for 2v2?']);
  });

  it('takes a message back for everybody, but only for its author', async () => {
    const { ada, bo, cy } = await clan();
    await ada.store.chat.say('Oops');
    const [{ hash }] = get(ada.store.chat.state).messages;
    cy.store.chat.receive({ type: 'takenBack', hash, author: bo.state().settings.mine!.member });
    expect(cy.chat()).toEqual(['ADA: Oops']);
    await ada.store.chat.takeBack(hash);
    for (const player of [ada, bo, cy]) expect(player.chat()).toEqual([]);
    await settle(10_000);
    for (const player of [ada, bo, cy]) expect(player.chat()).toEqual([]);
  });

  it('keeps the messages when the clan moves, and forgets them with the clan', async () => {
    const { ada, bo, cy } = await clan();
    await cy.store.chat.say('So long');
    await ada.store.chat.say('Bye');
    await ada.store.remove(ada.find('CY'));
    await settle(30_000);
    await bo.store.chat.say('Who was that?');
    expect(ada.chat()).toEqual(['CY: So long', 'me: Bye', 'BO: Who was that?']);
    expect(bo.chat()).toEqual(['CY: So long', 'ADA: Bye', 'me: Who was that?']);
    expect(cy.chat()).toEqual([]);
    await bo.store.leave();
    expect(bo.chat()).toEqual([]);
    expect(bo.state().settings.chat.earlier).toEqual([]);
  });

  it('shows the tag outside only if I want that', async () => {
    const { cy } = await clan();
    expect(cy.store.tag()).toBeUndefined();
    cy.store.setShowTag(true);
    expect(cy.store.tag()).toBe('OWL');
  });
});
