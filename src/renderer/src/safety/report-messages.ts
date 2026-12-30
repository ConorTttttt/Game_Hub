import { AGENT_KEY, cleanNickname } from '../lobby/messages.js';
import {
  MAX_NOTE,
  MAX_STATEMENT,
  MAX_STATEMENTS,
  REPORT_REASONS,
  shorten,
  type PlayerReport,
  type ReportReason,
  type Statement,
} from './safety-store.js';

export type ReportMessage =
  | { type: 'report'; nickname: string; report: PlayerReport }
  | { type: 'report-received'; id: string };

/** The lobby zome drops messages above 4,000 bytes. */
export const MAX_REPORT_BYTES = 3_900;

const bytes = (text: string) => new TextEncoder().encode(text).length;

/** A report as it is sent: with as many of the latest messages as fit. */
export function reportContent(nickname: string, report: PlayerReport): string {
  const { id, at, player, reason } = report;
  const { place, agent, nickname: name, party } = player;
  const write = (note: string, said: Statement[]) =>
    JSON.stringify({
      type: 'report',
      nickname,
      report: {
        id,
        at,
        // The network address of a party is nobody else's business.
        player: { place, agent, nickname: name.slice(0, 60), party: party?.name.slice(0, 60) },
        reason,
        note,
        said,
      },
    });
  let { note } = report;
  while (note && bytes(write(note, [])) > MAX_REPORT_BYTES) {
    note = shorten(note, Math.floor(note.length / 2));
  }
  let said = report.said;
  while (said.length > 0 && bytes(write(note, said)) > MAX_REPORT_BYTES) said = said.slice(1);
  return write(note, said);
}

/** Without characters that are invisible or reorder the text around them. */
function cleanText(value: unknown, max: number): string {
  if (typeof value !== 'string') return '';
  return shorten(value.replace(/[^\P{C}\n]/gu, '').trim(), max);
}

const time = (value: unknown): number | undefined =>
  typeof value === 'number' && Math.abs(value) < 8e15 ? value : undefined;

const isId = (value: unknown): value is string =>
  typeof value === 'string' && /^[\w-]{1,60}$/.test(value);

type Unknown<T> = { [K in keyof T]?: unknown };

function parseReport(value: Unknown<PlayerReport> | null | undefined): PlayerReport | undefined {
  const player = value?.player as Unknown<PlayerReport['player']> | null | undefined;
  const nickname = cleanNickname(player?.nickname);
  const at = time(value?.at);
  if (!value || !player || !nickname || at === undefined || !isId(value.id)) return undefined;
  const { agent, place } = player;
  if (typeof agent !== 'string' || !AGENT_KEY.test(agent)) return undefined;
  if (place !== 'lobby' && place !== 'party') return undefined;
  if (!REPORT_REASONS.includes(value.reason as ReportReason)) return undefined;
  const party = cleanNickname(player.party);
  const said = Array.isArray(value.said) ? (value.said as (Unknown<Statement> | null)[]) : [];
  return {
    id: value.id,
    at,
    player: { place, agent, nickname, ...(party ? { party: { dnaHash: '', name: party } } : {}) },
    reason: value.reason as ReportReason,
    note: cleanText(value.note, MAX_NOTE),
    said: said
      .slice(-MAX_STATEMENTS)
      .map((s) => ({ text: cleanText(s?.text, MAX_STATEMENT), at: time(s?.at) }))
      .filter((s) => s.text),
  };
}

/** Undefined for a message that has nothing to do with reports. */
export function parseReportMessage(content: string): ReportMessage | 'malformed' | undefined {
  let value: Record<string, unknown> | null;
  try {
    value = JSON.parse(content);
  } catch {
    return undefined;
  }
  if (value?.type === 'report-received') {
    return isId(value.id) ? { type: 'report-received', id: value.id } : 'malformed';
  }
  if (value?.type !== 'report') return undefined;
  const nickname = cleanNickname(value.nickname);
  const report = parseReport(value.report as Unknown<PlayerReport> | null);
  return nickname && report ? { type: 'report', nickname, report } : 'malformed';
}
