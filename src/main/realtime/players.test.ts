import { encodeHashToBase64 } from '@holochain/client';
import { describe, expect, it } from 'vitest';

import { agentInfosInclude } from './players';

const key = (n: number) => new Uint8Array(32).fill(n);
const agent = (n: number) =>
  encodeHashToBase64(new Uint8Array([0x84, 0x20, 0x24, ...key(n), 0, 0, 0, 0]));
const info = (n: number) =>
  JSON.stringify({
    agentInfo: JSON.stringify({ agent: Buffer.from(key(n)).toString('base64url'), url: 'x' }),
    signature: 's',
  });

describe('agentInfosInclude', () => {
  it('finds only the agents that the conductor knows', () => {
    expect(agentInfosInclude([info(1), info(251)], agent(251))).toBe(true);
    expect(agentInfosInclude([info(1)], agent(2))).toBe(false);
    expect(agentInfosInclude(['not json', null, {}], agent(1))).toBe(false);
  });
});
