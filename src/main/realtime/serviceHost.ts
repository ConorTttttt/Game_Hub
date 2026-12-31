import type { AgentPubKeyB64, DnaHashB64 } from '@holochain/client';

import { callerName, type ServiceCaller, type ServiceHost } from '../services/types';
import { encodeOffer, matchScope, OFFER_LIFETIME_MS, verifyOffer, type Sign } from './offer';
import type { HelperAddress } from './helperProcess';

export const REALTIME_SERVICE_ID = 'realtime';

export interface GameIdentity {
  dna: DnaHashB64;
  agent: AgentPubKeyB64;
  sign: Sign;
}

export interface RealtimeHostDeps {
  /** The DNA and the player's key of an installed game. */
  identityOf(appletId: string): Promise<GameIdentity>;
  /** Whether the agent is in the network of this DNA, according to the conductor. */
  isPlayerOf(dna: DnaHashB64, agent: AgentPubKeyB64): Promise<boolean>;
  relayUrls(): string[];
  /** The person hides their IP address. A game can ask for that too, but never undo it. */
  hideAddress(): boolean;
  allowLoopback: boolean;
  open(session: number, args: Record<string, unknown>): Promise<HelperAddress>;
  /** Hands the game's window the port of the session that `open` made. */
  deliverPort(session: number, senderId: number, callId: string): void;
  connect(session: number, args: Record<string, unknown>): Promise<void>;
  close(session: number, reason: string): Promise<void>;
  now(): number;
}

interface GameSession {
  match: string;
  identity: GameIdentity;
}

type Args = { match: string; relayOnly: boolean } | { sessionId: string; offer?: string };

/**
 * Direct connections between two players, as the host service `realtime`. A
 * game names a match and gets an offer to pass on; it never names an address.
 * Every session has its own endpoint key, socket and port, so games cannot
 * see each other's traffic.
 */
export function createRealtimeServiceHost(deps: RealtimeHostDeps): ServiceHost {
  const sessions = new Map<string, GameSession>();
  let next = 1;

  const open = async (
    caller: ServiceCaller,
    args: { match: string; relayOnly: boolean },
    senderId: number,
    callId: string,
  ): Promise<{ sessionId: string; offer: string; agent: string }> => {
    if (caller.kind !== 'applet') throw new Error('Realtime is for installed games');
    const identity = await deps.identityOf(caller.appletId);
    const session = next++;
    const endpoint = await deps.open(session, {
      agent: identity.agent,
      scope: matchScope(identity.dna, args.match),
      relayUrl: deps.relayUrls()[0],
      relayOnly: args.relayOnly || deps.hideAddress(),
    });
    try {
      const expiresAt = deps.now() + OFFER_LIFETIME_MS;
      const { dna, agent } = identity;
      const offer = await encodeOffer(
        { v: 1, dna, match: args.match, agent, endpoint, expiresAt },
        identity.sign,
      );
      deps.deliverPort(session, senderId, callId);
      sessions.set(String(session), { match: args.match, identity });
      return { sessionId: String(session), offer, agent };
    } catch (e) {
      await deps.close(session, 'The session could not start');
      throw e;
    }
  };

  const connect = async (sessionId: string, text: string): Promise<{ agent: string }> => {
    const session = sessions.get(sessionId);
    if (!session) throw new Error('The session is closed');
    const { dna, agent: self } = session.identity;
    const offer = verifyOffer(text, {
      dna,
      match: session.match,
      self,
      relayUrls: deps.relayUrls(),
      allowLoopback: deps.allowLoopback,
      now: deps.now(),
    });
    if (!(await deps.isPlayerOf(dna, offer.agent))) {
      throw new Error("The offer is from someone who is not in this game's network");
    }
    await deps.connect(Number(sessionId), {
      peer: { agent: offer.agent, endpoint: offer.endpoint },
    });
    return { agent: offer.agent };
  };

  const close = async (sessionId: string, reason: string): Promise<void> => {
    if (sessions.delete(sessionId)) await deps.close(Number(sessionId), reason);
  };

  return {
    id: REALTIME_SERVICE_ID,
    name: 'Game connections',
    // The registry's egress is an HTTP allowlist, which does not fit datagrams
    // to players. `connect` makes the check that takes its place.
    egress: 'remote',
    ops: {
      open: { consent: 'grant', session: 'opens', callers: ['applet'], parse: parseOpen },
      connect: { consent: 'grant', session: 'uses', callers: ['applet'], parse: parseConnect },
      close: { consent: 'none', session: 'closes', callers: ['applet'], parse: parseSession },
    },
    consentPrompt: (caller) => ({
      title: 'Connect to other players?',
      message: `${callerName(caller)} wants to connect to the players you play with`,
      detail:
        (deps.hideAddress()
          ? 'Players you connect to cannot see your IP address. '
          : 'Players you connect to can see your IP address. ') +
        'The game can reach only players in ' +
        'its own network, not other addresses. You can revoke this permission later in Services.',
    }),
    handle: async (op, rawArgs, ctx) => {
      const args = rawArgs as Args;
      if ('match' in args) return open(ctx.origin.caller, args, ctx.origin.senderId, ctx.callId);
      if (op === 'connect') return connect(args.sessionId, args.offer ?? '');
      return close(args.sessionId, 'The game closed the connection');
    },
    closeSession: close,
  };
}

const MATCH_PATTERN = /^[\w.:-]{1,64}$/;

function parseOpen(args: unknown): Args {
  const { match, relayOnly } = (args ?? {}) as Record<string, unknown>;
  if (typeof match !== 'string' || !MATCH_PATTERN.test(match)) {
    throw new Error('match must have 1 to 64 letters, digits or . _ : -');
  }
  return { match, relayOnly: relayOnly === true };
}

function parseSession(args: unknown): Args {
  const { sessionId } = (args ?? {}) as Record<string, unknown>;
  if (typeof sessionId !== 'string') throw new Error('sessionId must be a string');
  return { sessionId };
}

function parseConnect(args: unknown): Args {
  const { offer } = (args ?? {}) as Record<string, unknown>;
  if (typeof offer !== 'string') throw new Error('offer must be a string');
  return { ...parseSession(args), offer };
}
