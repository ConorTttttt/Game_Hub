import { describe, expect, it } from 'vitest';
import {
  ConnectionQuality,
  isMyConnection,
  readCounters,
  type CallCounters,
} from './connection-quality.js';

/** Measures a call that receives 100 packets each time, of which some are lost. */
function measured(times: number, lost: number, rest: Partial<CallCounters> = {}) {
  const quality = new ConnectionQuality();
  for (let i = 0; i <= times; i++) {
    quality.add({
      packetsReceived: i * (100 - lost),
      packetsLost: i * lost,
      sentLoss: undefined,
      pingMs: 40,
      ...rest,
    });
  }
  return quality.problem();
}

describe('ConnectionQuality', () => {
  it('finds nothing wrong with a good connection', () => {
    expect(measured(3, 1)).toBeUndefined();
  });

  it('tells a weak connection from a poor one', () => {
    expect(measured(3, 8)).toEqual({ level: 'weak', lossPercent: 8, pingMs: 40 });
    expect(measured(3, 30)?.level).toBe('poor');
  });

  it('waits until it has seen enough', () => {
    expect(measured(2, 30)).toBeUndefined();
  });

  it('notices what the other side does not receive, also while they are silent', () => {
    const silent = { packetsReceived: 0, packetsLost: 0 };
    expect(measured(3, 0, { ...silent, sentLoss: 0.2 })?.level).toBe('poor');
    expect(measured(3, 0, silent)).toBeUndefined();
  });

  it('notices a long delay', () => {
    expect(measured(3, 0, { pingMs: 400 })?.level).toBe('weak');
    expect(measured(3, 0, { pingMs: 900 })?.level).toBe('poor');
  });

  it('forgets a short disturbance', () => {
    const quality = new ConnectionQuality();
    let packetsLost = 0;
    for (const lost of [0, 50, 0, 0, 0]) {
      packetsLost += lost;
      quality.add({ packetsReceived: 0, packetsLost, sentLoss: undefined, pingMs: 40 });
    }
    expect(quality.problem()).toBeUndefined();
  });
});

describe('isMyConnection', () => {
  const problem = { level: 'weak', lossPercent: 8, pingMs: 40 } as const;

  it('blames my side only when most members are affected', () => {
    expect(isMyConnection([problem, problem, undefined])).toBe(true);
    expect(isMyConnection([problem, undefined])).toBe(false);
    expect(isMyConnection([problem])).toBe(false);
  });
});

describe('readCounters', () => {
  it('reads the counters from the reports of a call', () => {
    expect(
      readCounters([
        { type: 'inbound-rtp', packetsReceived: 90, packetsLost: 10 },
        { type: 'remote-inbound-rtp', fractionLost: 0.1 },
        { type: 'candidate-pair', nominated: false, currentRoundTripTime: 9 },
        { type: 'candidate-pair', nominated: true, currentRoundTripTime: 0.05 },
      ]),
    ).toEqual({ packetsReceived: 90, packetsLost: 10, sentLoss: 0.1, pingMs: 50 });
  });
});
