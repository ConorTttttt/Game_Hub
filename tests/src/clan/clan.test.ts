import { expect, test, vi } from 'vitest';
import {
  dhtSync,
  enableAndGetAgentApp,
  runScenario,
  type Conductor,
  type PlayerApp,
  type Scenario,
} from '@holochain-open-dev/tryorama';
import {
  encodeHashToBase64,
  fakeAgentPubKey,
  type ActionHash,
  type AgentPubKey,
  type AgentPubKeyB64,
  type Signature,
} from '@holochain/client';
import { encode } from '@msgpack/msgpack';

import { getCellByRoleName } from '../shared.js';

const CLAN_HAPP = process.cwd() + '/../resources/default-apps/clan.happ';

type Admission = {
  member: AgentPubKey;
  lobbyKey: AgentPubKey;
  admittedBy: AgentPubKey;
  officerSignature: Signature | null;
  signature: Signature;
};
type Clan = {
  leader: AgentPubKey;
  info: { name: string; tag: string; about: string; status: string } | null;
  members: { agent: AgentPubKey; lobbyKey: AgentPubKey; nickname: string; role: string }[];
};
type Newcomer = { conductor: Conductor; key: AgentPubKey; lobbyKey: AgentPubKey };

const INFO = { name: 'Night Owls', tag: 'OWL', about: '', status: 'open' };

const call = <T>(player: PlayerApp, fn_name: string, payload: unknown = null): Promise<T> =>
  getCellByRoleName(player, 'clan').callZome({ zome_name: 'clan', fn_name, payload });

async function newcomer(scenario: Scenario): Promise<Newcomer> {
  const conductor = await scenario.addConductor();
  const key = await conductor.adminWs().generateAgentPubKey();
  return { conductor, key, lobbyKey: await fakeAgentPubKey() };
}

async function join(
  { conductor, key }: Newcomer,
  leader: AgentPubKeyB64,
  admission?: Admission,
): Promise<PlayerApp> {
  const appInfo = await conductor.installApp({
    appBundleSource: { type: 'path', value: CLAN_HAPP },
    options: {
      agentPubKey: key,
      rolesSettings: {
        clan: {
          type: 'provisioned',
          value: {
            modifiers: { properties: { leader } },
            membrane_proof: admission && encode(admission),
          },
        },
      },
    },
  });
  const { installed_app_id } = appInfo;
  const port = await conductor.attachAppInterface();
  const { token } = await conductor.adminWs().issueAppAuthenticationToken({ installed_app_id });
  const appWs = await conductor.connectAppWs(token, port);
  const app = await enableAndGetAgentApp(conductor.adminWs(), appWs, appInfo);
  return { conductor, appWs, ...app };
}

async function newClan(scenario: Scenario) {
  const founder = await newcomer(scenario);
  const leader = encodeHashToBase64(founder.key);
  const ada = await join(founder, leader);
  await call(ada, 'set_info', INFO);
  await call(ada, 'introduce_myself', { nickname: 'Ada', lobbyKey: founder.lobbyKey });
  return { ada, leader };
}

async function enter(by: PlayerApp, who: Newcomer, leader: AgentPubKeyB64, nickname: string) {
  const { key: member, lobbyKey } = who;
  const player = await join(who, leader, await call(by, 'admit', { member, lobbyKey }));
  await call(player, 'introduce_myself', { nickname, lobbyKey });
  return player;
}

const roster = async (player: PlayerApp) =>
  Object.fromEntries(
    (await call<Clan>(player, 'get_clan')).members.map((m) => [m.nickname, m.role]),
  );

test('the leader and an officer let players in, and a member can leave', async () => {
  await runScenario(async (scenario) => {
    const { ada, leader } = await newClan(scenario);
    const dna = getCellByRoleName(ada, 'clan').cell_id[0];
    const [b, c] = [await newcomer(scenario), await newcomer(scenario)];
    const bo = await enter(ada, b, leader, 'Bo');
    await scenario.shareAllAgents();
    await dhtSync([ada, bo], dna);

    // A member who is no officer cannot admit anybody, or speak for the clan.
    const cy = { member: c.key, lobbyKey: c.lobbyKey };
    await expect(call(bo, 'admit', cy)).rejects.toThrow('only the leader and officers');
    await expect(call(bo, 'set_info', { ...INFO, name: 'Mine' })).rejects.toThrow(
      'only the leader',
    );
    await expect(call(bo, 'appoint', b.key)).rejects.toThrow('only the leader');

    await call(ada, 'appoint', b.key);
    await dhtSync([ada, bo], dna);
    const cleo = await enter(bo, c, leader, 'Cleo');
    await scenario.shareAllAgents();
    const all = [ada, bo, cleo];
    await dhtSync(all, dna);
    for (const player of all) {
      expect(await roster(player)).toEqual({ Ada: 'leader', Bo: 'officer', Cleo: 'member' });
      expect((await call<Clan>(player, 'get_clan')).info).toEqual(INFO);
    }

    // A new name takes the place of the old one.
    await call(cleo, 'introduce_myself', { nickname: 'Cy', lobbyKey: c.lobbyKey });
    await call(bo, 'leave');
    await call(ada, 'set_info', { ...INFO, status: 'moved' });
    await dhtSync(all, dna);
    for (const player of all) {
      expect(await roster(player)).toEqual({ Ada: 'leader', Cy: 'member' });
      expect((await call<Clan>(player, 'get_clan')).info?.status).toBe('moved');
    }
  });
});

type ChatMessage = { hash: ActionHash; author: AgentPubKey; message: { text: string } | null };

test('members chat, also with those who were away, and take back only their own words', async () => {
  await runScenario(async (scenario) => {
    const { ada, leader } = await newClan(scenario);
    const dna = getCellByRoleName(ada, 'clan').cell_id[0];
    const [b, c] = [await newcomer(scenario), await newcomer(scenario)];
    const bo = await enter(ada, b, leader, 'Bo');
    await scenario.shareAllAgents();
    await dhtSync([ada, bo], dna);
    const heard: unknown[] = [];
    bo.appWs.on('signal', (signal) => heard.push(signal));

    const say = (player: PlayerApp, text: string, lobbyKey: AgentPubKey, to: AgentPubKey[] = []) =>
      call<ChatMessage>(player, 'say', { message: { text, nickname: 'X', lobbyKey }, to });
    const read = (player: PlayerApp, known: ActionHash[] = []) =>
      call<ChatMessage[]>(player, 'get_messages', known);
    const texts = async (player: PlayerApp) => (await read(player)).map((m) => m.message?.text);

    const hello = await say(ada, 'Up for 2v2?', b.lobbyKey, [b.key]);
    await vi.waitFor(() => expect(heard).toHaveLength(1), 20_000);
    await expect(say(bo, 'x'.repeat(501), b.lobbyKey)).rejects.toThrow('1 to 500 characters');
    await say(bo, 'In ten minutes', b.lobbyKey);
    await dhtSync([ada, bo], dna);

    // Cleo joins later, and reads what was said before.
    const cleo = await enter(ada, c, leader, 'Cleo');
    await scenario.shareAllAgents();
    await dhtSync([ada, bo, cleo], dna);
    expect(await texts(cleo)).toEqual(['Up for 2v2?', 'In ten minutes']);
    // Whoever has a message already is not sent its text again.
    const [first, second] = await read(cleo, [hello.hash]);
    expect([first.message, second.message?.text]).toEqual([null, 'In ten minutes']);

    await expect(call(bo, 'take_back', { hash: hello.hash, to: [] })).rejects.toThrow('your own');
    await call(ada, 'take_back', { hash: hello.hash, to: [] });
    await dhtSync([ada, bo, cleo], dna);
    for (const player of [ada, bo, cleo]) expect(await texts(player)).toEqual(['In ten minutes']);
  });
});

test('nobody gets in without an admission of their own', async () => {
  await runScenario(async (scenario) => {
    const { ada, leader } = await newClan(scenario);
    const [b, eve] = [await newcomer(scenario), await newcomer(scenario)];
    const bo = await enter(ada, b, leader, 'Bo');

    // They know everything about the network, but nobody let them in.
    await expect(join(eve, leader)).rejects.toThrow();
    const forOther = await call<Admission>(ada, 'admit', { member: b.key, lobbyKey: b.lobbyKey });
    await expect(join(eve, leader, forOther)).rejects.toThrow();
    await expect(join(eve, leader, { ...forOther, member: eve.key })).rejects.toThrow();

    // Bo joined properly, but cannot use somebody else's key in the lobby.
    await expect(
      call(bo, 'introduce_myself', { nickname: 'Bo', lobbyKey: eve.lobbyKey }),
    ).rejects.toThrow('lobby key of somebody else');
  });
});
