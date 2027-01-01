import { describe, it, expect } from 'vitest';
import { Value } from '@sinclair/typebox/value';
import { AppletToParentRequest } from './validationSchemas';

describe('AppletToParentRequest schema: service-call', () => {
  it('accepts a call with and without arguments', () => {
    expect(
      Value.Check(AppletToParentRequest, {
        type: 'service-call',
        service: 'audio-sources',
        op: 'request',
      }),
    ).toBe(true);
    expect(
      Value.Check(AppletToParentRequest, {
        type: 'service-call',
        service: 'asr',
        op: 'open-session',
        args: { language: 'en' },
      }),
    ).toBe(true);
  });

  it('rejects extra properties, so a frame cannot claim a caller identity', () => {
    expect(
      Value.Check(AppletToParentRequest, {
        type: 'service-call',
        service: 'asr',
        op: 'status',
        caller: { kind: 'moss' },
      }),
    ).toBe(false);
  });

  it('rejects the removed request-audio-sources request', () => {
    expect(Value.Check(AppletToParentRequest, { type: 'request-audio-sources' })).toBe(false);
  });
});

describe('AppletToParentRequest schema: report-match', () => {
  const player = (place: number) => ({ agent: new Uint8Array(39), place });
  const accepts = (result: unknown) =>
    Value.Check(AppletToParentRequest, { type: 'report-match', result });

  it('takes a result with or without a start', () => {
    const result = { matchId: 'm', players: [player(1), player(2)] };
    expect(accepts(result)).toBe(true);
    expect(accepts({ ...result, startedAt: 1000 })).toBe(true);
  });

  it('refuses a match without an opponent, an id or a proper place', () => {
    expect(accepts({ matchId: 'm', players: [player(1)] })).toBe(false);
    expect(accepts({ matchId: '', players: [player(1), player(2)] })).toBe(false);
    expect(accepts({ matchId: 'm', players: [player(0), player(2)] })).toBe(false);
  });
});

describe('AppletToParentRequest schema: user-select-screen-area', () => {
  it('accepts the bare request', () => {
    expect(Value.Check(AppletToParentRequest, { type: 'user-select-screen-area' })).toBe(true);
  });

  it('rejects extra properties', () => {
    expect(Value.Check(AppletToParentRequest, { type: 'user-select-screen-area', id: 'x' })).toBe(
      false,
    );
  });
});

describe('AppletToParentRequest schema: open-match', () => {
  it('takes no arguments', () => {
    expect(Value.Check(AppletToParentRequest, { type: 'open-match' })).toBe(true);
    expect(Value.Check(AppletToParentRequest, { type: 'open-match', id: 'x' })).toBe(false);
  });
});

describe('AppletToParentRequest schema: signed results', () => {
  const check = (request: unknown) => Value.Check(AppletToParentRequest, request);
  const key = new Uint8Array(39);
  const terms = {
    match_id: 'a'.repeat(32),
    mode: 'hold',
    kind: 'versus',
    game_version: '4.7.1',
    started_at: 1_700_000_000_000_000,
    players: [key, key],
    teams: [0, 1],
  };

  it('takes a match from its terms to its result', () => {
    const signatures = [new Uint8Array(64), new Uint8Array(64)];
    expect(check({ type: 'signed-results-key' })).toBe(true);
    expect(check({ type: 'signed-results-sign', terms })).toBe(true);
    expect(check({ type: 'signed-results-start', terms, signatures })).toBe(true);
    const result = { ending: 'finished', kills: [3, 4], points: [100, 60] };
    const report = { match_hash: key, result, guns: [{ gun: 'rifle', kills: 3 }] };
    expect(check({ type: 'signed-results-report', report })).toBe(true);
  });

  it('refuses anything else in them', () => {
    expect(check({ type: 'signed-results-key', player: key })).toBe(false);
    expect(check({ type: 'signed-results-sign', terms: { ...terms, name: 'Ada' } })).toBe(false);
    expect(check({ type: 'signed-results-sign', terms: { ...terms, kind: 'both' } })).toBe(false);
    expect(check({ type: 'signed-results-start', terms, signatures: [key] })).toBe(false);
  });
});

describe('AppletToParentRequest schema: quick-match', () => {
  it('accepts the number of the last finished round and nothing else', () => {
    const check = (finished: unknown) =>
      Value.Check(AppletToParentRequest, { type: 'quick-match', finished });
    expect(check(0)).toBe(true);
    expect(check(2)).toBe(true);
    expect(check('2')).toBe(false);
    expect(check(-1)).toBe(false);
  });
});
