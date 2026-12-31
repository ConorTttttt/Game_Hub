import { get } from '@holochain-open-dev/stores';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
    let settings: ClanSettings = { ...NO_CLAN, ...saved };
    /** The networks on this computer, by app. */
    const apps = new Map<string, { seed: string; member: string }>();
    const connect = (appId: string): ClanConnection => {
      const { seed, member } = apps.get(appId)!;
      const network = this.networks.get(seed)!;
      return {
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
          this.networks.set(seed, { leader, members: [], officers: new Set() });
        } else if (admission !== btoa(`${seed} lets in ${member}`)) throw new Error('not admitted');
        apps.set(`clan#${member}`, { seed, member });
        return `clan#${member}`;
      }),
      uninstall: async (appId) => void apps.delete(appId),
      connect,
      loadSettings: () => settings,
      saveSettings: (s) => (settings = s),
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
    return { store, deps, apps, state, roster, find };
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

  it('shows the tag outside only if I want that', async () => {
    const { cy } = await clan();
    expect(cy.store.tag()).toBeUndefined();
    cy.store.setShowTag(true);
    expect(cy.store.tag()).toBe('OWL');
  });
});
