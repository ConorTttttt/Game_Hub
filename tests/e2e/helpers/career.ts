import type { Page } from '@playwright/test';
import type { SignedMatchResult, SignedMatchTerms } from '@theweave/api';

export type PlayedMatch = {
  mode: string;
  kind: SignedMatchTerms['kind'];
  result: SignedMatchResult;
  /** What each player made their own kills with. */
  guns: { gun: string; kills: number }[][];
};

/**
 * Calls the network of signed results as the game would, from the window of a player who has
 * the career page open. Byte arrays travel as lists of numbers.
 */
function callRecords<T>(page: Page, fnName: string, payload: unknown): Promise<T> {
  return page.evaluate(
    async ([fn_name, input]) => {
      type Client = { callZome(request: unknown): Promise<unknown> };
      type Store = { getAppClient(appId: string): Promise<[Client, unknown]> };
      const find = (root: Document | ShadowRoot): Element | undefined => {
        for (const element of root.querySelectorAll('*')) {
          if (element.localName === 'career-page') return element;
          const inside = element.shadowRoot && find(element.shadowRoot);
          if (inside) return inside;
        }
        return undefined;
      };
      const toBytes = (value: unknown): unknown => {
        if (Array.isArray(value)) return value.map(toBytes);
        if (typeof value !== 'object' || value === null) return value;
        if ('bytes' in value) return new Uint8Array(value.bytes as number[]);
        return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, toBytes(v)]));
      };
      const store = (find(document) as unknown as { _mossStore: Store })._mossStore;
      const [client] = await store.getAppClient('records#ironhold-records-2');
      const answer = await client.callZome({
        role_name: 'records',
        zome_name: 'records',
        fn_name,
        payload: toBytes(input),
      });
      return answer instanceof Uint8Array ? { bytes: [...answer] } : answer;
    },
    [fnName, payload] as const,
  ) as Promise<T>;
}

/** Signs, starts and reports a match as the games of all its players do. The first one hosts. */
export async function playMatch(pages: Page[], { mode, kind, result, guns }: PlayedMatch) {
  const terms = {
    match_id: crypto.randomUUID().replaceAll('-', ''),
    mode,
    kind,
    game_version: '4.7.1',
    started_at: Date.now() * 1000,
    players: await Promise.all(pages.map((page) => callRecords(page, 'my_key', null))),
    teams: [],
  };
  const signatures = await Promise.all(pages.map((page) => callRecords(page, 'sign_match', terms)));
  const hashes = [];
  for (const page of pages) {
    hashes.push(await callRecords(page, 'start_match', { terms, signatures }));
  }
  for (const [i, page] of pages.entries()) {
    await callRecords(page, 'report_match', { match_hash: hashes[i], result, guns: guns[i] });
  }
}
