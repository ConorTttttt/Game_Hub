import {
  decodeHashFromBase64,
  encodeHashToBase64,
  type AgentPubKeyB64,
  type EntryHash,
} from '@holochain/client';
import type {
  AppletToParentRequest,
  SignedMatchReport,
  SignedMatchResult,
  SignedMatchTerms,
  SignedRecord,
  SignedResults,
  UnreportedMatch,
} from '@theweave/api';

/** A match as the records zome returns it. See holochain/README.md of Operation Ironhold. */
export type ZomeMatch = {
  match_hash: EntryHash;
  terms: SignedMatchTerms;
  status: 'confirmed' | 'cut_short' | 'disputed' | 'unconfirmed';
  reports: (SignedMatchResult | null)[];
  outcomes: ('won' | 'drew' | 'lost' | 'finished')[];
};

export type CallRecords = <T>(fnName: string, payload?: unknown) => Promise<T>;

/** How many of the latest matches are searched for one that I have not reported. */
const SEARCHED = 20;

const sameResult = (a: SignedMatchResult, b: SignedMatchResult) =>
  a.ending === b.ending &&
  String(a.kills) === String(b.kills) &&
  String(a.points) === String(b.points);

/** The matches that count as soon as I confirm what all the others say. */
export function unreported(matches: ZomeMatch[], me: AgentPubKeyB64): UnreportedMatch[] {
  return matches.flatMap(({ match_hash, terms, reports }) => {
    const seat = terms.players.findIndex((p) => encodeHashToBase64(p) === me);
    if (seat < 0 || reports[seat]) return [];
    const others = reports.filter((_, i) => i !== seat);
    const [result] = others;
    if (!result || !others.every((r) => r && sameResult(r, result))) return [];
    const at = Math.floor(terms.started_at / 1000);
    return [{ match_hash, mode: terms.mode, at, seat, result }];
  });
}

/** What a game may do in the network of signed results, as this player. */
export function resultsForGames(call: CallRecords, myKey: AgentPubKeyB64): SignedResults {
  const player = decodeHashFromBase64(myKey);
  return {
    key: async () => player,
    sign: (terms) => call('sign_match', terms),
    start: (match) => call('start_match', match),
    report: async (report: SignedMatchReport) => {
      await call('report_match', report);
    },
    record: async () => {
      const { modes, guns } = await call<SignedRecord>('get_record', { player, local: true });
      return { modes, guns };
    },
    unreported: async () =>
      unreported(await call('get_matches', { player, limit: SEARCHED, local: true }), myKey),
  };
}

type ResultsRequest = Extract<AppletToParentRequest, { type: `signed-results-${string}` }>;

/** Answers what a game asked. Without `results`, the player has no career to record it for. */
export async function answerGame(results: SignedResults | undefined, request: ResultsRequest) {
  if (request.type === 'signed-results-key') return results ? results.key() : null;
  if (!results) throw new Error('There is no career that this game can record matches for.');
  switch (request.type) {
    case 'signed-results-sign':
      return results.sign(request.terms);
    case 'signed-results-start':
      return results.start({ terms: request.terms, signatures: request.signatures });
    case 'signed-results-report':
      return results.report(request.report);
    case 'signed-results-record':
      return results.record();
    case 'signed-results-unreported':
      return results.unreported();
  }
}
