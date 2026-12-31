/** What members of a party send each other to set up a livestream. */

/** The foyer stream that carries these signals. */
export const LIVE_STREAM = '_live';

export const MAX_GAME_NAME = 80;

/** What a stream may be encoded with. All are played by every hub. */
export const STREAM_CODECS = ['avc1.42E01F', 'vp8'] as const;
export type StreamCodec = (typeof STREAM_CODECS)[number];

export type LiveSignal =
  /** Sent regularly while live. */
  | { type: 'live'; stream: string; game: string; codec: StreamCodec; full: boolean }
  | { type: 'end'; stream: string }
  /** Asks to watch. The streamer serves only the holder of this MoQ key. */
  | { type: 'watch'; stream: string; key: string }
  | { type: 'admit'; stream: string; key: string; address: string }
  | { type: 'refuse'; stream: string };

const STREAM = /^[0-9a-f]{32}$/;
const KEY = /^[0-9a-f]{64}$/;
const MAX_ADDRESS = 2000;

const matches = (value: unknown, pattern: RegExp): value is string =>
  typeof value === 'string' && pattern.test(value);

/** Reads what a peer sent. Peers are not trusted, so anything malformed stops here. */
export function parseLiveSignal(content: string): LiveSignal | undefined {
  let value: unknown;
  try {
    value = JSON.parse(content);
  } catch {
    return undefined;
  }
  if (typeof value !== 'object' || value === null) return undefined;
  const { type, stream, game, codec, full, key, address } = value as Record<string, unknown>;
  if (!matches(stream, STREAM)) return undefined;
  switch (type) {
    case 'end':
    case 'refuse':
      return { type, stream };
    case 'live': {
      const known = STREAM_CODECS.find((c) => c === codec);
      if (!known || typeof game !== 'string' || typeof full !== 'boolean') return undefined;
      return { type, stream, game: game.slice(0, MAX_GAME_NAME), codec: known, full };
    }
    case 'watch':
      return matches(key, KEY) ? { type, stream, key } : undefined;
    case 'admit':
      if (!matches(key, KEY)) return undefined;
      if (typeof address !== 'string' || address.length > MAX_ADDRESS) return undefined;
      return { type, stream, key, address };
    default:
      return undefined;
  }
}
