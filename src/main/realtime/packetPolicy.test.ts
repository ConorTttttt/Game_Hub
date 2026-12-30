import { describe, expect, it } from 'vitest';

import { checkGamePacket, PacketBudget, PACKETS_PER_SECOND } from './packetPolicy';

describe('checkGamePacket', () => {
  it('accepts packets up to the limit of their lane', () => {
    expect(checkGamePacket([1, new Uint8Array(1024)])).toMatchObject({ kind: 1 });
    expect(checkGamePacket([1, new Uint8Array(1025)])).toMatch(/limit is 1024/);
    expect(checkGamePacket([2, new Uint8Array(4096)])).toMatchObject({ kind: 2 });
    expect(checkGamePacket([2, new Uint8Array(4097)])).toMatch(/limit is 4096/);
  });

  it('refuses control frames and other shapes', () => {
    expect(checkGamePacket([0, new Uint8Array(1)])).toMatch(/Unknown/);
    expect(checkGamePacket({ op: 'open' })).toMatch(/A packet is/);
    expect(checkGamePacket([1, 'text'])).toMatch(/A packet is/);
  });
});

describe('PacketBudget', () => {
  it('stops a flood and recovers with time', () => {
    let now = 0;
    const budget = new PacketBudget(() => now);
    for (let i = 0; i < PACKETS_PER_SECOND; i++) expect(budget.take(100)).toBe(true);
    expect(budget.take(100)).toBe(false);
    now = 100;
    expect(budget.take(100)).toBe(true);
  });
});
