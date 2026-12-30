import type { AgentPubKeyB64 } from '@holochain/client';
import { writable, type Readable } from '@holochain-open-dev/stores';
import { AGENT_KEY, cleanNickname } from '../lobby/messages.js';

/** Somebody who gets reports, known by their key in the lobby. */
export type Moderator = { name: string; key: AgentPubKeyB64 };

const REFRESH_EVERY_MS = 60 * 60_000;
const RETRY_AFTER_MS = 5 * 60_000;

/** Undefined if this is not a list of moderators at all. Single wrong entries are left out. */
export function parseModerators(value: unknown): Moderator[] | undefined {
  const list = (value as { moderators?: unknown } | null)?.moderators;
  if (!Array.isArray(list)) return undefined;
  const moderators = new Map<AgentPubKeyB64, Moderator>();
  for (const entry of list as ({ name?: unknown; key?: unknown } | null)[]) {
    const name = cleanNickname(entry?.name);
    const key = entry?.key;
    if (name && typeof key === 'string' && AGENT_KEY.test(key)) moderators.set(key, { name, key });
  }
  return [...moderators.values()];
}

export interface ModeratorsDeps {
  fetch(): Promise<unknown>;
  load(): Moderator[];
  save(moderators: Moderator[]): void;
}

/** The moderators that Game Hub names online. The last known ones count while I am offline. */
export class Moderators {
  private readonly _list = writable<Moderator[]>([]);
  readonly list: Readable<Moderator[]> = this._list;
  private nextRefresh = 0;

  constructor(private readonly deps: ModeratorsDeps) {
    this._list.set(deps.load());
  }

  async refreshIfOld(now = Date.now()) {
    if (now >= this.nextRefresh) await this.refresh(now);
  }

  async refresh(now = Date.now()) {
    this.nextRefresh = now + RETRY_AFTER_MS;
    try {
      const moderators = parseModerators(await this.deps.fetch());
      if (!moderators) throw new Error('This is not a list of moderators.');
      this.nextRefresh = now + REFRESH_EVERY_MS;
      this.deps.save(moderators);
      this._list.set(moderators);
    } catch (e) {
      console.warn('[safety] The moderators could not be read', e);
    }
  }
}
