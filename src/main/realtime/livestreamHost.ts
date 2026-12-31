import type { OpSpec, ServiceHost } from '../services/types';
import type { HelperAddress } from './helperProcess';
import { checkAddress } from './offer';

export const LIVESTREAM_SERVICE_ID = 'livestream';

/** The helper numbers all sessions of the hub together. Games count up from 1. */
const FIRST_SESSION = 0x8000_0000;

export interface LivestreamHostDeps {
  relayUrls(): string[];
  allowLoopback: boolean;
  open(
    session: number,
    op: 'publish' | 'watch',
    args: Record<string, unknown>,
  ): Promise<HelperAddress>;
  deliverPort(session: number, senderId: number, callId: string): void;
  request(
    session: number,
    op: 'admit' | 'evict' | 'connect',
    args: Record<string, unknown>,
  ): Promise<void>;
  close(session: number, reason: string): Promise<void>;
}

type Args = Record<'stream' | 'agent' | 'sessionId' | 'key' | 'address', string>;

const PATTERNS: Record<keyof Args, RegExp> = {
  stream: /^[0-9a-f]{32}$/,
  agent: /^uhCAk[\w-]{20,80}$/,
  sessionId: /^\d{1,10}$/,
  key: /^[0-9a-f]{64}$/,
  address: /^[^\n]{1,2000}$/,
};

/** Keeps only the named arguments, each of the form it must have. */
const parser =
  (...names: Array<keyof Args>) =>
  (raw: unknown): Partial<Args> => {
    const given = (raw ?? {}) as Record<string, unknown>;
    return Object.fromEntries(
      names.map((name) => {
        const value = given[name];
        if (typeof value !== 'string' || !PATTERNS[name].test(value)) {
          throw new Error(`Bad ${name}`);
        }
        return [name, value];
      }),
    );
  };

const op = (names: Array<keyof Args>, session: OpSpec['session']): OpSpec => ({
  // The person presses Go live or Watch in the hub's own window.
  consent: 'none',
  callers: ['moss'],
  session,
  parse: parser(...names),
});

/**
 * Livestreams between members of a party, for the hub's own window only; no
 * game can reach them. The window decides who may watch, from signals whose
 * sender Holochain vouches for. The helper serves only the keys it admits.
 */
export function createLivestreamHost(deps: LivestreamHostDeps): ServiceHost {
  let next = FIRST_SESSION;

  const open = async (
    kind: 'publish' | 'watch',
    { agent, stream }: Args,
    senderId: number,
    callId: string,
  ): Promise<{ sessionId: string; endpoint: HelperAddress }> => {
    const session = next++;
    const relayUrl = deps.relayUrls()[0];
    const endpoint = await deps.open(session, kind, { agent, scope: stream, relayUrl });
    try {
      deps.deliverPort(session, senderId, callId);
    } catch (e) {
      await deps.close(session, 'The session could not start');
      throw e;
    }
    return { sessionId: String(session), endpoint };
  };

  return {
    id: LIVESTREAM_SERVICE_ID,
    name: 'Livestreams',
    egress: 'remote',
    ops: {
      publish: op(['agent', 'stream'], 'opens'),
      watch: op(['agent', 'stream'], 'opens'),
      admit: op(['sessionId', 'agent', 'key'], 'uses'),
      evict: op(['sessionId', 'agent'], 'uses'),
      connect: op(['sessionId', 'agent', 'key', 'address'], 'uses'),
      close: op(['sessionId'], 'closes'),
    },
    consentPrompt: () => {
      throw new Error('Livestreams ask in the window');
    },
    handle: async (name, rawArgs, ctx) => {
      const args = rawArgs as Args;
      const { agent, key } = args;
      const session = Number(args.sessionId);
      switch (name) {
        case 'publish':
        case 'watch':
          return open(name, args, ctx.origin.senderId, ctx.callId);
        case 'admit':
          return deps.request(session, 'admit', { agent, key });
        case 'evict':
          return deps.request(session, 'evict', { agent });
        case 'connect': {
          const address = checkAddress(args.address, {
            relayUrls: deps.relayUrls(),
            allowLoopback: deps.allowLoopback,
          });
          return deps.request(session, 'connect', {
            peer: { agent, endpoint: { id: key, address } },
          });
        }
        default:
          return deps.close(session, 'The stream ended');
      }
    },
    closeSession: (sessionId, reason) => deps.close(Number(sessionId), reason),
  };
}
