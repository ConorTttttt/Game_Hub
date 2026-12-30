// A stand-in for a game loop: 60 packets a second to the other player, each
// one with the acknowledgements a game would carry in its snapshots. It uses
// only the channel, so it runs in the page and in a Web Worker alike.

import type { RealtimeChannel } from '@theweave/api/dist/realtime-channel.js';

export const PACKETS_PER_SECOND = 60;
export const PACKET_BYTES = 800;
/** Starting up is not play: packets in this time count for loss, not for delay. */
const WARM_UP_MS = 2000;
const MAX_ACKS = 40;

export interface MatchResult {
  sent: number;
  /** Different packets received from the other player. */
  received: number;
  /** Packets missing before the first one that arrived: this player was not listening yet. */
  missedAtStart: number;
  /** Round trips in ms, without the time the other player held the acknowledgement. */
  rtts: number[];
  /** Packets sent in each second of the match. */
  sentPerSecond: number[];
  /** The longest time without a packet from the other player. */
  longestGapMs: number;
  reliableInOrder: boolean;
  reliableReceived: number;
  path?: string;
  transportRttMs?: number;
}

export async function playMatch(channel: RealtimeChannel, seconds: number): Promise<MatchResult> {
  const sentAt: number[] = [];
  const toAck: Array<{ seq: number; at: number }> = [];
  const seen = new Set<number>();
  const result: MatchResult = {
    sent: 0,
    received: 0,
    missedAtStart: 0,
    rtts: [],
    sentPerSecond: Array<number>(seconds).fill(0),
    longestGapMs: 0,
    reliableInOrder: true,
    reliableReceived: 0,
  };
  const start = performance.now();
  let lastReceived = start;

  const stopListening = channel.on('message', (data, lane) => {
    const now = performance.now();
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    if (lane === 'reliable') {
      if (view.getUint32(0) !== result.reliableReceived) result.reliableInOrder = false;
      result.reliableReceived++;
      return;
    }
    const seq = view.getUint32(0);
    seen.add(seq);
    toAck.push({ seq, at: now });
    if (now - start > WARM_UP_MS) {
      result.longestGapMs = Math.max(result.longestGapMs, now - lastReceived);
    }
    lastReceived = now;
    for (let i = 0; i < view.getUint8(4); i++) {
      const acked = view.getUint32(5 + i * 8);
      const heldMs = view.getFloat32(9 + i * 8);
      if (sentAt[acked] - start > WARM_UP_MS) result.rtts.push(now - sentAt[acked] - heldMs);
    }
  });

  const total = seconds * PACKETS_PER_SECOND;
  for (let seq = 0; seq < total; seq++) {
    const due = start + (seq * 1000) / PACKETS_PER_SECOND;
    const early = due - performance.now();
    if (early > 0) await new Promise((r) => setTimeout(r, early));
    const packet = new Uint8Array(PACKET_BYTES);
    const view = new DataView(packet.buffer);
    const acks = toAck.splice(0, MAX_ACKS);
    view.setUint32(0, seq);
    view.setUint8(4, acks.length);
    const now = performance.now();
    acks.forEach((ack, i) => {
      view.setUint32(5 + i * 8, ack.seq);
      view.setFloat32(9 + i * 8, now - ack.at);
    });
    sentAt[seq] = now;
    channel.send(packet, 'unreliable');
    result.sent++;
    const second = Math.floor((now - start) / 1000);
    if (second < seconds) result.sentPerSecond[second]++;
    // Six times a second something happens that must not get lost, such as a shot.
    if (seq % 10 === 0) {
      const event = new Uint8Array(32);
      new DataView(event.buffer).setUint32(0, seq / 10);
      channel.send(event, 'reliable');
    }
  }
  // Long enough for the last packets, and for a player who started later.
  await new Promise((r) => setTimeout(r, 2000));
  stopListening();
  result.received = seen.size;
  result.missedAtStart = seen.size === 0 ? 0 : Math.min(...seen);
  result.path = channel.stats.path;
  result.transportRttMs = channel.stats.rttMs;
  return result;
}
