/** Calls are measured this often. */
export const MEASURE_INTERVAL_MS = 2000;
/** Judged over a few measurements, so that one hiccup shows nothing. */
const WINDOW = 3;
/** Fewer packets than this say nothing about the loss. */
const MIN_PACKETS = 20;

/** From here on, a call sounds worse than it should. */
const WEAK = { loss: 0.05, pingMs: 300 };
/** From here on, words go missing or people talk over each other. */
const POOR = { loss: 0.15, pingMs: 600 };

/** What a call has counted since it began. */
export interface CallCounters {
  packetsReceived: number;
  packetsLost: number;
  /** The share of my packets that the other side last reported as lost. */
  sentLoss: number | undefined;
  pingMs: number | undefined;
}

export interface ConnectionProblem {
  level: 'weak' | 'poor';
  lossPercent: number;
  pingMs: number;
}

/** Judges the connection to one member. */
export class ConnectionQuality {
  private last: CallCounters | undefined;
  private readonly losses: number[] = [];
  private readonly pings: number[] = [];

  add(counters: CallCounters): void {
    const { last } = this;
    this.last = counters;
    if (counters.pingMs !== undefined) push(this.pings, counters.pingMs);
    if (!last) return;
    const received = counters.packetsReceived - last.packetsReceived;
    // A packet that arrives late is taken off the count again.
    const lost = Math.max(0, counters.packetsLost - last.packetsLost);
    const receivedLoss = received + lost < MIN_PACKETS ? 0 : lost / (received + lost);
    push(this.losses, Math.max(receivedLoss, counters.sentLoss ?? 0));
  }

  problem(): ConnectionProblem | undefined {
    if (this.losses.length < WINDOW) return undefined;
    const loss = average(this.losses);
    const pingMs = average(this.pings);
    const reaches = (limit: typeof WEAK) => loss >= limit.loss || pingMs >= limit.pingMs;
    if (!reaches(WEAK)) return undefined;
    return {
      level: reaches(POOR) ? 'poor' : 'weak',
      lossPercent: Math.round(loss * 100),
      pingMs: Math.round(pingMs),
    };
  }
}

/**
 * Whether the trouble is on my side: then it shows with most members at once.
 * With only one other member, nobody can tell.
 */
export function isMyConnection(problems: ReadonlyArray<ConnectionProblem | undefined>): boolean {
  return problems.length >= 2 && problems.filter(Boolean).length > problems.length / 2;
}

/** Reads the counters of a call from its WebRTC statistics. */
export function readCounters(stats: Iterable<Record<string, unknown>>): CallCounters {
  const counters: CallCounters = {
    packetsReceived: 0,
    packetsLost: 0,
    sentLoss: undefined,
    pingMs: undefined,
  };
  for (const report of stats) {
    if (report.type === 'inbound-rtp') {
      counters.packetsReceived = number(report.packetsReceived) ?? 0;
      counters.packetsLost = number(report.packetsLost) ?? 0;
    } else if (report.type === 'remote-inbound-rtp') {
      counters.sentLoss = number(report.fractionLost);
    } else if (report.type === 'candidate-pair' && report.nominated) {
      const seconds = number(report.currentRoundTripTime);
      if (seconds !== undefined) counters.pingMs = seconds * 1000;
    }
  }
  return counters;
}

function number(value: unknown): number | undefined {
  return typeof value === 'number' ? value : undefined;
}

function push(values: number[], value: number): void {
  values.push(value);
  if (values.length > WINDOW) values.shift();
}

function average(values: ReadonlyArray<number>): number {
  return values.length === 0 ? 0 : values.reduce((sum, x) => sum + x, 0) / values.length;
}
