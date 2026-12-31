import { get, writable, type Readable } from '@holochain-open-dev/stores';

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const REFRESH_EVERY_MS = 60 * 60_000;
const RETRY_AFTER_MS = 5 * 60_000;
const CHECK_EVERY_MS = 30_000;
const DAY_MS = 24 * 60 * 60_000;

/** A time each week at which players of Game Hub meet. The clock is the one of `timeZone`. */
export type GameNight = {
  day: string;
  /** "20:00" */
  time: string;
  timeZone: string;
  minutes: number;
};

export type Meeting = { start: number; end: number };

function isTimeZone(value: unknown): value is string {
  if (typeof value !== 'string' || !value) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/** Undefined if this is not a list of game nights at all. Single wrong entries are left out. */
export function parseGameNights(value: unknown): GameNight[] | undefined {
  const list = (value as { gameNights?: unknown } | null)?.gameNights;
  if (!Array.isArray(list)) return undefined;
  return (list as (Partial<GameNight> | null)[]).filter(
    (night): night is GameNight =>
      DAYS.includes(night?.day ?? '') &&
      /^([01]\d|2[0-3]):[0-5]\d$/.test(night?.time ?? '') &&
      isTimeZone(night?.timeZone) &&
      Number.isInteger(night?.minutes) &&
      night!.minutes! > 0 &&
      night!.minutes! <= 12 * 60,
  );
}

/** What a clock in the time zone shows, as if it were UTC. */
function wallClock(at: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
  }).formatToParts(at);
  const n = (type: string) => Number(parts.find((p) => p.type === type)!.value);
  return Date.UTC(n('year'), n('month') - 1, n('day'), n('hour'), n('minute'));
}

/** The meeting of this night that is on now, or else the next one. */
function meetingOf({ day, time, timeZone, minutes }: GameNight, now: number): Meeting {
  const [hour, minute] = time.split(':').map(Number);
  const today = Math.floor(wallClock(now, timeZone) / DAY_MS) * DAY_MS;
  // From yesterday, because a night can go on past midnight.
  for (let date = today - DAY_MS; ; date += DAY_MS) {
    if (DAYS[new Date(date).getUTCDay()] !== day) continue;
    const wanted = date + (hour * 60 + minute) * 60_000;
    // The second step gets it right when the clocks change in between.
    let start = wanted;
    for (let i = 0; i < 2; i++) start += wanted - wallClock(start, timeZone);
    const end = start + minutes * 60_000;
    if (end > now) return { start, end };
  }
}

export function nextGameNight(nights: GameNight[], now: number): Meeting | undefined {
  return nights.map((night) => meetingOf(night, now)).sort((a, b) => a.start - b.start)[0];
}

export interface GameNightsDeps {
  fetch(): Promise<unknown>;
  wantsReminder(): boolean;
  setReminder(on: boolean): void;
  onStart(): void;
}

export type GameNightsState = { nights: GameNight[]; reminder: boolean };

/** The game nights that Game Hub announces online, and my reminder for them. */
export class GameNights {
  private readonly _state = writable<GameNightsState>({ nights: [], reminder: false });
  readonly state: Readable<GameNightsState> = this._state;
  private nextRefresh = 0;
  private toldStart: number | undefined;

  constructor(private readonly deps: GameNightsDeps) {
    this._state.update((state) => ({ ...state, reminder: deps.wantsReminder() }));
  }

  start() {
    const check = () => void this.check();
    check();
    setInterval(check, CHECK_EVERY_MS);
  }

  setReminder(reminder: boolean) {
    this.deps.setReminder(reminder);
    this._state.update((state) => ({ ...state, reminder }));
  }

  async check(now = Date.now()) {
    if (now >= this.nextRefresh) await this.refresh(now);
    const { nights, reminder } = get(this._state);
    const meeting = nextGameNight(nights, now);
    if (!reminder || !meeting || meeting.start > now || this.toldStart === meeting.start) return;
    this.toldStart = meeting.start;
    this.deps.onStart();
  }

  private async refresh(now: number) {
    this.nextRefresh = now + RETRY_AFTER_MS;
    try {
      const nights = parseGameNights(await this.deps.fetch());
      if (!nights) throw new Error('This is not a list of game nights.');
      this.nextRefresh = now + REFRESH_EVERY_MS;
      this._state.update((state) => ({ ...state, nights }));
    } catch (e) {
      console.warn('[quick match] The game nights could not be read', e);
    }
  }
}
