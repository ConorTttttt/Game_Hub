import { get } from '@holochain-open-dev/stores';
import { describe, expect, it, vi } from 'vitest';
import { GameNights, nextGameNight, parseGameNights, type GameNight } from './game-nights.js';

const night: GameNight = {
  day: 'thursday',
  time: '20:00',
  timeZone: 'Europe/London',
  minutes: 120,
};
const at = (iso: string) => Date.parse(iso);
const next = (iso: string, nights = [night]) => {
  const meeting = nextGameNight(nights, at(iso));
  return meeting && new Date(meeting.start).toISOString();
};

describe('nextGameNight', () => {
  it('finds the next one, and the one that is on', () => {
    // 7 January 2027 is a Thursday.
    expect(next('2027-01-04T12:00:00Z')).toBe('2027-01-07T20:00:00.000Z');
    expect(next('2027-01-07T21:59:00Z')).toBe('2027-01-07T20:00:00.000Z');
    expect(next('2027-01-07T22:00:00Z')).toBe('2027-01-14T20:00:00.000Z');
  });

  it('keeps the time of the clock when summer time starts', () => {
    // The clocks go forward on 28 March 2027.
    expect(next('2027-03-26T12:00:00Z')).toBe('2027-04-01T19:00:00.000Z');
    expect(next('2027-07-01T12:00:00Z')).toBe('2027-07-01T19:00:00.000Z');
  });

  it('knows that the day differs between time zones, and that nights pass midnight', () => {
    const tokyo = { ...night, timeZone: 'Asia/Tokyo', time: '01:00' };
    expect(next('2027-01-06T12:00:00Z', [tokyo])).toBe('2027-01-06T16:00:00.000Z');
    const late = { ...night, time: '23:00', minutes: 180 };
    expect(next('2027-01-08T01:00:00Z', [late])).toBe('2027-01-07T23:00:00.000Z');
  });

  it('takes the earliest of several, and none of none', () => {
    expect(next('2027-01-04T12:00:00Z', [night, { ...night, day: 'tuesday' }])).toBe(
      '2027-01-05T20:00:00.000Z',
    );
    expect(next('2027-01-04T12:00:00Z', [])).toBeUndefined();
  });
});

describe('parseGameNights', () => {
  it('leaves out wrong entries, and refuses what is no list', () => {
    const wrong = [{ ...night, day: 'someday' }, { ...night, time: '25:00' }, null];
    const alsoWrong = [
      { ...night, timeZone: 'Mars/Base' },
      { ...night, minutes: 0 },
    ];
    expect(parseGameNights({ gameNights: [night, ...wrong, ...alsoWrong] })).toEqual([night]);
    expect(parseGameNights({})).toBeUndefined();
    expect(parseGameNights(null)).toBeUndefined();
  });
});

describe('GameNights', () => {
  it('reminds once per night, and only if I want that', async () => {
    let wanted = false;
    const onStart = vi.fn();
    const nights = new GameNights({
      fetch: async () => ({ gameNights: [night] }),
      wantsReminder: () => wanted,
      setReminder: (on) => (wanted = on),
      onStart,
    });
    await nights.check(at('2027-01-07T20:01:00Z'));
    expect(onStart).not.toHaveBeenCalled();
    nights.setReminder(true);
    expect(get(nights.state).reminder).toBe(true);
    await nights.check(at('2027-01-07T20:02:00Z'));
    await nights.check(at('2027-01-07T20:03:00Z'));
    expect(onStart).toHaveBeenCalledOnce();
    await nights.check(at('2027-01-14T19:59:00Z'));
    expect(onStart).toHaveBeenCalledOnce();
    await nights.check(at('2027-01-14T20:00:00Z'));
    expect(onStart).toHaveBeenCalledTimes(2);
  });
});
