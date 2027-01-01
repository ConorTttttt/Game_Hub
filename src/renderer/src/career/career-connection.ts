import {
  decodeHashFromBase64,
  encodeHashToBase64,
  type AgentPubKey,
  type AppClient,
  type EntryHash,
} from '@holochain/client';
import { fromUint8Array, toUint8Array } from 'js-base64';
import type { MatchMode } from '../open-matches/modes.js';
import type { CareerMatch, CareerRecord, GunKills, ModeRecord } from './career-record.js';
import type { CareerConnection } from './career-store.js';

/** As the records zome returns them. See holochain/README.md of Operation Ironhold. */
type ZomeRecord = {
  modes: ModeRecord[];
  guns: GunKills[];
  cut_short: number;
  disputed: number;
  unconfirmed: number;
  missing_reports: number;
};
type ZomeMatch = {
  match_hash: EntryHash;
  terms: {
    mode: MatchMode;
    /** In microseconds. */
    started_at: number;
    players: AgentPubKey[];
    teams: number[];
  };
  status: CareerMatch['status'];
  reports: ({ kills: number[] } | null)[];
  outcomes: NonNullable<CareerMatch['outcome']>[];
};

/** Undefined if the match is not one of this player. */
export function toCareerMatch(
  { match_hash, terms, status, reports, outcomes }: ZomeMatch,
  me: string,
): CareerMatch | undefined {
  const players = terms.players.map((p) => encodeHashToBase64(p));
  const seat = players.indexOf(me);
  if (seat < 0) return undefined;
  // Without an agreed result, my own word is all there is to show.
  const kills = reports[seat]?.kills ?? [];
  const withMe = (other: number) =>
    terms.mode === 'coop' || (terms.teams.length > 0 && terms.teams[other] === terms.teams[seat]);
  return {
    id: encodeHashToBase64(match_hash),
    mode: terms.mode,
    at: Math.floor(terms.started_at / 1000),
    status,
    outcome: outcomes[seat],
    myKills: kills[seat],
    others: players
      .map((player, i) => ({ player, kills: kills[i], withMe: withMe(i) }))
      .filter((_, i) => i !== seat),
  };
}

/** The records zome. `client` is asked for on every call, because a dropped connection is replaced. */
export async function connectToRecords(
  client: () => Promise<AppClient>,
): Promise<CareerConnection> {
  const call = async <T>(fn_name: string, payload: unknown = null): Promise<T> =>
    (await client()).callZome({ role_name: 'records', zome_name: 'records', fn_name, payload });
  const myKey = encodeHashToBase64(await call<AgentPubKey>('my_key'));

  return {
    myKey,
    record: async (player): Promise<CareerRecord> => {
      const r = await call<ZomeRecord>('get_record', {
        player: decodeHashFromBase64(player),
        local: true,
      });
      const { modes, guns, cut_short, disputed, unconfirmed, missing_reports } = r;
      return {
        ...{ modes, guns, disputed, unconfirmed },
        cutShort: cut_short,
        missingReports: missing_reports,
      };
    },
    myMatches: async (limit) =>
      (
        await call<ZomeMatch[]>('get_matches', {
          player: decodeHashFromBase64(myKey),
          limit,
          local: true,
        })
      )
        .map((m) => toCareerMatch(m, myKey))
        .filter((m): m is CareerMatch => !!m),
    sign: async (owner) =>
      fromUint8Array(await call<Uint8Array>('sign_owner', decodeHashFromBase64(owner))),
    check: ({ player, proof }, owner) =>
      call('check_owner', {
        player: decodeHashFromBase64(player),
        owner: decodeHashFromBase64(owner),
        signature: toUint8Array(proof),
      }),
  };
}
