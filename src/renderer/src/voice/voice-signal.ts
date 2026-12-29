/** What members of a group send each other to set up a voice call. */

/** The foyer stream that carries voice signals. */
export const VOICE_STREAM = '_voice';

const MAX_ID_LENGTH = 64;
/** An audio-only description is a few kilobytes. */
const MAX_SDP_LENGTH = 20_000;

export type VoiceSignal =
  /** Sent regularly while in voice. A new session means that the peer left and joined again. */
  | { type: 'here'; session: string }
  | { type: 'bye'; session: string }
  | {
      type: 'offer' | 'answer';
      /** The voice session of the sender. */
      session: string;
      /** The voice session of the receiver that this is meant for. */
      to: string;
      /** One per call attempt, so that a late answer is never applied to a newer call. */
      call: string;
      sdp: string;
    };

function isId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_ID_LENGTH;
}

/** Reads what a peer sent. Peers are not trusted, so anything malformed stops here. */
export function parseVoiceSignal(content: string): VoiceSignal | undefined {
  let value: unknown;
  try {
    value = JSON.parse(content);
  } catch {
    return undefined;
  }
  if (typeof value !== 'object' || value === null) return undefined;
  const { type, session, to, call, sdp } = value as Record<string, unknown>;
  if (!isId(session)) return undefined;
  if (type === 'here' || type === 'bye') return { type, session };
  if (type !== 'offer' && type !== 'answer') return undefined;
  if (!isId(to) || !isId(call)) return undefined;
  if (typeof sdp !== 'string' || sdp.length > MAX_SDP_LENGTH) return undefined;
  return { type, session, to, call, sdp };
}
