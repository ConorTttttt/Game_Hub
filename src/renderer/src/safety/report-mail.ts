import type { AgentPubKeyB64 } from '@holochain/client';
import { get, type Readable } from '@holochain-open-dev/stores';
import type { Moderator } from './moderators.js';
import { parseReportMessage, reportContent, type ReportMessage } from './report-messages.js';
import type { PlayerReport, ReceivedReport, SafetyStore } from './safety-store.js';

/** How often to try a moderator who does not seem to be in the lobby, but may be hidden there. */
export const TRY_HIDDEN_EVERY_MS = 5 * 60_000;
/** One round sends at most this many, so that a long list does not hold up the lobby. */
const MAX_PER_ROUND = 10;

export interface ReportMailDeps {
  safety: SafetyStore;
  moderators: Readable<Moderator[]>;
  lobby: Readable<{
    myKey: AgentPubKeyB64 | undefined;
    online: { agent: AgentPubKeyB64 }[];
    settings: Me['settings'] & { nickname: string; blocked: AgentPubKeyB64[] };
  }>;
  send(content: string, to: AgentPubKeyB64[]): Promise<void>;
  onReport(received: ReceivedReport): void;
}

type Me = {
  myKey: AgentPubKeyB64 | undefined;
  settings: { friends: { agent: AgentPubKeyB64; partyKey?: AgentPubKeyB64 }[] };
};

/**
 * The moderators who should get a report: not myself, and not the one it is about. A
 * player has another key in parties than in the lobby. Only for a friend I know both.
 */
export function recipients(
  { player }: Pick<PlayerReport, 'player'>,
  moderators: Moderator[],
  { myKey, settings }: Me,
): Moderator[] {
  const friend = settings.friends.find((f) => f.partyKey === player.agent);
  return moderators.filter(
    ({ key }) => key !== myKey && key !== player.agent && key !== friend?.agent,
  );
}

/**
 * Brings reports to the moderators in messages of the lobby. A report is sent again
 * until each of them confirms it, so it waits until both of us are in the lobby. It
 * is not stored in the network, where everybody would keep a copy of it for good.
 */
export class ReportMail {
  private lastTryHidden = -Infinity;

  constructor(private readonly deps: ReportMailDeps) {}

  /** To be called regularly while I am in the lobby. */
  async sendWaiting(now = Date.now()) {
    const { safety, lobby, moderators } = this.deps;
    const me = get(lobby);
    const { online, settings } = me;
    const here = new Set(online.map((p) => p.agent));
    const tryHidden = now - this.lastTryHidden >= TRY_HIDDEN_EVERY_MS;
    if (tryHidden) this.lastTryHidden = now;
    const due = get(safety.state).reports.flatMap((report) => {
      const { receivedBy } = report;
      if (!receivedBy) return [];
      const to = recipients(report, get(moderators), me)
        .map(({ key }) => key)
        .filter((key) => !receivedBy.includes(key) && (tryHidden || here.has(key)));
      return to.length > 0 ? [{ report, to }] : [];
    });
    await Promise.all(
      due
        .slice(-MAX_PER_ROUND)
        .map(({ report, to }) => this.deps.send(reportContent(settings.nickname, report), to)),
    );
  }

  /** Returns whether the message was about a report. */
  receive(from: AgentPubKeyB64, content: string): boolean {
    const message = parseReportMessage(content);
    if (!message) return false;
    if (message !== 'malformed') this.handle(from, message);
    return true;
  }

  private handle(from: AgentPubKeyB64, message: ReportMessage) {
    const { safety, moderators, lobby } = this.deps;
    const isModerator = (key: string | undefined) => get(moderators).some((m) => m.key === key);
    if (message.type === 'report-received') {
      if (isModerator(from)) safety.confirmReport(message.id, from);
      return;
    }
    const { myKey, settings } = get(lobby);
    if (!isModerator(myKey) || settings.blocked.includes(from)) return;
    const { nickname, report } = message;
    const received = { from, nickname, report };
    const result = safety.receiveReport(received);
    if (result === 'full') return;
    if (result === 'new') this.deps.onReport(received);
    this.deps
      .send(JSON.stringify({ type: 'report-received', id: report.id } satisfies ReportMessage), [
        from,
      ])
      .catch((e) => console.warn('[safety] A report could not be confirmed', e));
  }
}
