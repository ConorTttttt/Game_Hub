import { describe, expect, it } from 'vitest';
import type { ServiceDescription } from '@theweave/api';

import { HIDE_ADDRESS_ID, LOCAL_NETWORK_ID, serviceNav } from './service-nav';

const described = (id: string, enabled: boolean): ServiceDescription => ({
  id,
  name: id,
  enabled,
  egress: 'local',
  ops: [],
});

describe('serviceNav', () => {
  it('puts the known services in a fixed order and the settings of Game Hub last', () => {
    const nav = serviceNav(
      [described('membrane', false), described('audio-sources', true), described('asr', true)],
      true,
      true,
    );
    expect(nav.map((e) => e.id)).toEqual([
      'asr',
      'audio-sources',
      'membrane',
      LOCAL_NETWORK_ID,
      HIDE_ADDRESS_ID,
    ]);
  });

  it('places an unknown service after the known ones, by id', () => {
    const nav = serviceNav(
      [described('zeta', false), described('asr', true), described('git', false)],
      false,
      true,
    );
    expect(nav.map((e) => e.id)).toEqual(['asr', 'git', 'zeta', LOCAL_NETWORK_ID, HIDE_ADDRESS_ID]);
  });

  it('puts Relay between Audio Sources and Membrane', () => {
    const nav = serviceNav(
      [described('membrane', false), described('relay', false), described('audio-sources', true)],
      false,
      true,
    );
    expect(nav.map((e) => e.id)).toEqual([
      'audio-sources',
      'relay',
      'membrane',
      LOCAL_NETWORK_ID,
      HIDE_ADDRESS_ID,
    ]);
  });

  it('carries each switch, with Local Network off until its state is known', () => {
    const nav = serviceNav([described('asr', true)], undefined, true);
    expect(nav).toEqual([
      { id: 'asr', enabled: true },
      { id: LOCAL_NETWORK_ID, enabled: false },
      { id: HIDE_ADDRESS_ID, enabled: true },
    ]);
  });
});
