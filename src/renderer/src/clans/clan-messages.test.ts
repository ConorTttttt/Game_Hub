import { describe, expect, it } from 'vitest';
import { parseClanMessage } from './clan-messages.js';

const id = 'b1b6a1de-7c6f-4b50-9f0e-0d4b1c7f8a11';
const key = `uhCAk${'a'.repeat(48)}`;
const parse = (message: object) => parseClanMessage(JSON.stringify(message));

describe('messages about clans', () => {
  it('reads complete ones', () => {
    const ask = { type: 'clan-ask', id, name: 'Night Owls', tag: 'OWL', moved: false };
    expect(parse(ask)).toEqual(ask);
    const welcome = { type: 'clan-welcome', id, seed: 's', leader: key, admission: 'QUJD' };
    expect(parse(welcome)).toEqual(welcome);
    expect(parse({ type: 'clan-out', clan: key })).toEqual({ type: 'clan-out', clan: key });
  });

  it('refuses the rest', () => {
    for (const bad of [
      { type: 'status', id },
      { type: 'clan-ask', id, name: '', tag: 'OWL' },
      { type: 'clan-ask', id, name: 'Night Owls', tag: 'O]' },
      { type: 'clan-ask', id: 'x', name: 'Night Owls', tag: 'OWL' },
      { type: 'clan-yes', id, key: 'nobody' },
      { type: 'clan-welcome', id, seed: 's', leader: key, admission: '<b>' },
      { type: 'clan-welcome', id, seed: 's', leader: key, admission: 'A'.repeat(2001) },
      { type: 'clan-where', clan: 'nobody' },
    ]) {
      expect(parse(bad)).toBeUndefined();
    }
    expect(parseClanMessage('{')).toBeUndefined();
  });
});
