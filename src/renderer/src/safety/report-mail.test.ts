import { get, writable } from '@holochain-open-dev/stores';
import { describe, expect, it, vi } from 'vitest';
import { Moderators, parseModerators, type Moderator } from './moderators.js';
import { ReportMail, TRY_HIDDEN_EVERY_MS } from './report-mail.js';
import { MAX_REPORT_BYTES, parseReportMessage, reportContent } from './report-messages.js';
import {
  MAX_INBOX_PER_PLAYER,
  NO_SAFETY,
  SafetyStore,
  type PlayerReport,
  type SafetySettings,
} from './safety-store.js';

const key = (letter: string) => `uhCAk${letter.repeat(48)}`;
const [ROWAN, FREYA, MALLORY] = [key('r'), key('f'), key('m')];
const mallory = {
  place: 'lobby' as const,
  agent: MALLORY,
  nickname: 'Mallory',
  said: [{ text: 'boo', at: 5 }],
};

function lobbyOf(...keys: string[]) {
  const moderators = writable<Moderator[]>([{ name: 'Freya', key: FREYA }]);
  const deaf = new Set<string>();
  const sent = vi.fn();
  const players = new Map<string, ReturnType<typeof player>>();
  function player(me: string) {
    const lobby = writable({
      myKey: me,
      online: keys.filter((k) => k !== me).map((agent) => ({ agent })),
      settings: {
        nickname: `name of ${me[5]}`,
        blocked: [] as string[],
        friends: [] as { agent: string; partyKey?: string }[],
      },
    });
    let saved: SafetySettings = NO_SAFETY;
    const safety = new SafetyStore({
      load: () => saved,
      save: (s) => (saved = s),
      lobby: { state: lobby, block: () => {} },
      forgetMember: () => {},
    });
    const onReport = vi.fn();
    const mail = new ReportMail({
      safety,
      moderators,
      lobby,
      onReport,
      send: async (content, to) => {
        sent(me, to);
        for (const k of to) if (!deaf.has(k)) players.get(k)?.mail.receive(me, content);
      },
    });
    return { safety, mail, lobby, onReport, state: () => get(safety.state) };
  }
  for (const k of keys) players.set(k, player(k));
  return { moderators, deaf, sent, get: (k: string) => players.get(k)! };
}

describe('ReportMail', () => {
  it('brings a report to the moderator once, and tells the sender', async () => {
    const lobby = lobbyOf(ROWAN, FREYA, MALLORY);
    const [rowan, freya, other] = [ROWAN, FREYA, MALLORY].map(lobby.get);
    rowan.safety.report(mallory, 'spam', 'again and again', true);
    lobby.deaf.add(FREYA);
    await rowan.mail.sendWaiting();
    expect(rowan.state().reports[0].receivedBy).toEqual([]);
    lobby.deaf.clear();
    await rowan.mail.sendWaiting();
    await rowan.mail.sendWaiting();
    expect(rowan.state().reports[0].receivedBy).toEqual([FREYA]);
    expect(lobby.sent.mock.calls.filter(([from]) => from === ROWAN)).toHaveLength(2);
    expect(freya.onReport).toHaveBeenCalledOnce();
    expect(freya.state().inbox).toMatchObject([
      {
        from: ROWAN,
        nickname: 'name of r',
        report: { reason: 'spam', note: 'again and again', said: [{ text: 'boo', at: 5 }] },
      },
    ]);
    expect(other.state().inbox).toEqual([]);
  });

  it('sends nothing that I kept for myself, until I decide to', async () => {
    const lobby = lobbyOf(ROWAN, FREYA);
    const rowan = lobby.get(ROWAN);
    rowan.safety.report(mallory, 'spam', '', false);
    await rowan.mail.sendWaiting();
    expect(lobby.sent).not.toHaveBeenCalled();
    rowan.safety.sendReport(rowan.state().reports[0].id);
    await rowan.mail.sendWaiting();
    expect(rowan.state().reports[0].receivedBy).toEqual([FREYA]);
  });

  it('never tells a moderator about a report on themselves', async () => {
    const lobby = lobbyOf(ROWAN, FREYA);
    const rowan = lobby.get(ROWAN);
    rowan.safety.report({ ...mallory, agent: FREYA }, 'spam', '', true);
    await rowan.mail.sendWaiting();
    expect(lobby.sent).not.toHaveBeenCalled();
    // The same for the key that a friend of mine has in parties.
    const friends = [{ agent: FREYA, partyKey: key('p') }];
    rowan.lobby.update((s) => ({ ...s, settings: { ...s.settings, friends } }));
    rowan.safety.report({ ...mallory, agent: key('p') }, 'spam', '', true);
    await rowan.mail.sendWaiting();
    expect(lobby.sent).not.toHaveBeenCalled();
  });

  it('tries a moderator who is not to be seen only now and then', async () => {
    const lobby = lobbyOf(ROWAN);
    const rowan = lobby.get(ROWAN);
    rowan.safety.report(mallory, 'spam', '', true);
    await rowan.mail.sendWaiting(0);
    await rowan.mail.sendWaiting(20_000);
    expect(lobby.sent).toHaveBeenCalledOnce();
    await rowan.mail.sendWaiting(TRY_HIDDEN_EVERY_MS);
    expect(lobby.sent).toHaveBeenCalledTimes(2);
  });

  it('believes a confirmation only from a moderator', () => {
    const lobby = lobbyOf(ROWAN, FREYA, MALLORY);
    const rowan = lobby.get(ROWAN);
    rowan.safety.report(mallory, 'spam', '', true);
    const content = JSON.stringify({ type: 'report-received', id: rowan.state().reports[0].id });
    expect(rowan.mail.receive(MALLORY, content)).toBe(true);
    expect(rowan.state().reports[0].receivedBy).toEqual([]);
  });

  it('limits what one player can send, and does not bring back a deleted report', async () => {
    const lobby = lobbyOf(ROWAN, FREYA);
    const [rowan, freya] = [ROWAN, FREYA].map(lobby.get);
    for (let i = 0; i <= MAX_INBOX_PER_PLAYER; i++) rowan.safety.report(mallory, 'spam', '', true);
    await rowan.mail.sendWaiting();
    await rowan.mail.sendWaiting();
    expect(freya.state().inbox).toHaveLength(MAX_INBOX_PER_PLAYER);
    const [received] = freya.state().inbox;
    freya.safety.deleteReceived(received);
    expect(freya.safety.receiveReport(received)).toBe('known');
    await rowan.mail.sendWaiting();
    expect(rowan.state().reports.every((r) => r.receivedBy?.length === 1)).toBe(true);
  });

  it('gets nothing from a player whom the moderator blocked', async () => {
    const lobby = lobbyOf(ROWAN, FREYA);
    const [rowan, freya] = [ROWAN, FREYA].map(lobby.get);
    freya.lobby.update((s) => ({ ...s, settings: { ...s.settings, blocked: [ROWAN] } }));
    rowan.safety.report(mallory, 'spam', '', true);
    await rowan.mail.sendWaiting();
    expect(freya.state().inbox).toEqual([]);
  });
});

describe('report messages', () => {
  const report: PlayerReport = {
    id: 'a-1',
    at: 7,
    player: { ...mallory, party: { dnaHash: 'secret', name: 'Harbour' } },
    reason: 'other',
    note: '長'.repeat(1000),
    said: Array.from({ length: 20 }, (_, i) => ({ text: `${i} ${'é'.repeat(480)}`, at: i })),
  };

  it('fits into one message with the latest texts, and without the address of the party', () => {
    const content = reportContent('Rowan', { ...report, note: 'short' });
    expect(new TextEncoder().encode(content).length).toBeLessThanOrEqual(MAX_REPORT_BYTES);
    expect(content).not.toContain('secret');
    const message = parseReportMessage(content);
    if (typeof message !== 'object' || message.type !== 'report') throw new Error('no report');
    expect(message.report.said.length).toBeGreaterThan(0);
    expect(message.report.said.at(-1)?.at).toBe(19);
    expect(message.report.player.party?.name).toBe('Harbour');
  });

  it('fits with a long note, and one that JSON makes much longer', () => {
    for (const note of [report.note, '\u0001'.repeat(1000)]) {
      const content = reportContent('Rowan', { ...report, note });
      expect(new TextEncoder().encode(content).length).toBeLessThanOrEqual(MAX_REPORT_BYTES);
      expect(parseReportMessage(content)).toMatchObject({ type: 'report' });
    }
  });

  it('stops malformed reports, and leaves other messages alone', () => {
    expect(parseReportMessage('{"type":"bye"}')).toBeUndefined();
    expect(parseReportMessage('null')).toBeUndefined();
    expect(parseReportMessage('{"type":"report","nickname":"x","report":null}')).toBe('malformed');
    const good = JSON.parse(reportContent('Rowan', report));
    good.report.player.agent = 'nobody';
    expect(parseReportMessage(JSON.stringify(good))).toBe('malformed');
  });

  it('cleans texts from strangers, and keeps line breaks', () => {
    const content = reportContent('Rowan', { ...report, note: 'a\u202eb\nc' });
    expect(parseReportMessage(content)).toMatchObject({ report: { note: 'ab\nc' } });
  });
});

describe('Moderators', () => {
  it('reads the list and leaves out wrong entries', () => {
    const list = [{ name: 'Freya', key: FREYA }, { name: 'x', key: 'y' }, null, { key: ROWAN }];
    expect(parseModerators({ moderators: list })).toEqual([{ name: 'Freya', key: FREYA }]);
    expect(parseModerators('<html>')).toBeUndefined();
    expect(parseModerators(null)).toBeUndefined();
  });

  it('keeps the last known list when the network fails', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const known = [{ name: 'Freya', key: FREYA }];
    const fetch = vi.fn().mockRejectedValueOnce(new Error('offline'));
    fetch.mockResolvedValue({ moderators: [] });
    const save = vi.fn();
    const moderators = new Moderators({ fetch, load: () => known, save });
    await moderators.refreshIfOld(1);
    expect(get(moderators.list)).toEqual(known);
    await moderators.refreshIfOld(60_000);
    expect(fetch).toHaveBeenCalledOnce();
    await moderators.refreshIfOld(600_000);
    expect(get(moderators.list)).toEqual([]);
    expect(save).toHaveBeenCalledWith([]);
    vi.restoreAllMocks();
  });
});
