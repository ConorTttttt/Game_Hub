import type { AgentPubKeyB64 } from '@holochain/client';
import type { VoiceSignal } from './voice-signal.js';

/** Everyone sends their audio to everyone else, so the upload grows with each member. */
export const MAX_IN_VOICE = 8;
export const HERE_INTERVAL_MS = 5000;
/** Three missed signs of life. */
export const GONE_AFTER_MS = 16_000;
/** A call that is not up by then is placed again: signals can be lost. */
export const REDIAL_AFTER_MS = 10_000;

/** The audio connection to one member. */
export interface VoiceCall {
  offer(): Promise<string>;
  /** Takes the offer of the other side and returns the answer to it. */
  answer(offerSdp: string): Promise<string>;
  accept(answerSdp: string): Promise<void>;
  isConnected(): boolean;
  close(): void;
}

export interface VoiceRoomDeps {
  me: AgentPubKeyB64;
  /** Best effort: a signal can be lost. */
  send(signal: VoiceSignal, to: AgentPubKeyB64[]): void;
  onlinePeers(): AgentPubKeyB64[];
  createCall(peer: AgentPubKeyB64): VoiceCall;
  onChange(): void;
  now(): number;
  newId(): string;
}

type Member = { session: string; lastHeard: number };
type ActiveCall = { id: string; session: string; downSince: number; call: VoiceCall };

/**
 * Who of a group is in voice, and the calls between them. Each member calls
 * each other one directly; there is no server that mixes the audio. A group is
 * followed also while I am not in voice, to show who is.
 */
export class VoiceRoom {
  private readonly heard = new Map<AgentPubKeyB64, Member>();
  private readonly calls = new Map<AgentPubKeyB64, ActiveCall>();
  private session: string | undefined;
  private lastHere = 0;

  constructor(private readonly deps: VoiceRoomDeps) {}

  get joined(): boolean {
    return this.session !== undefined;
  }

  /** The other members in voice. */
  members(): AgentPubKeyB64[] {
    return [...this.heard.keys()].sort();
  }

  isFull(): boolean {
    return this.heard.size >= MAX_IN_VOICE;
  }

  isConnected(peer: AgentPubKeyB64): boolean {
    return this.calls.get(peer)?.call.isConnected() ?? false;
  }

  join(): void {
    if (this.joined) return;
    if (this.isFull()) throw new Error('This voice party is full');
    this.session = this.deps.newId();
    this.announce();
    this.callMissing();
    this.deps.onChange();
  }

  leave(): void {
    if (!this.session) return;
    const session = this.session;
    this.session = undefined;
    for (const peer of [...this.calls.keys()]) this.hangUp(peer);
    this.deps.send({ type: 'bye', session }, this.audience());
    this.deps.onChange();
  }

  async receive(from: AgentPubKeyB64, signal: VoiceSignal): Promise<void> {
    if (from === this.deps.me) return;
    if (signal.type === 'bye') {
      if (this.heard.get(from)?.session === signal.session) this.remove(from);
      return;
    }
    this.heardFrom(from, signal.session);
    if (!this.session) return;
    if (signal.type === 'here') {
      this.callMissing();
      return;
    }
    if (signal.to !== this.session) return;
    if (signal.type === 'offer') await this.takeOffer(from, signal);
    else await this.takeAnswer(from, signal);
  }

  /** To be called about once per second. */
  tick(): void {
    const now = this.deps.now();
    for (const [peer, member] of [...this.heard]) {
      // Audio that still flows proves more than a lost sign of life.
      if (now - member.lastHeard > GONE_AFTER_MS && !this.isConnected(peer)) this.remove(peer);
    }
    if (!this.session) return;
    if (now - this.lastHere >= HERE_INTERVAL_MS) this.announce();
    for (const [peer, active] of [...this.calls]) {
      if (active.call.isConnected()) active.downSince = now;
      else if (this.iCall(peer) && now - active.downSince >= REDIAL_AFTER_MS) this.hangUp(peer);
    }
    this.callMissing();
  }

  private announce(): void {
    this.lastHere = this.deps.now();
    this.deps.send({ type: 'here', session: this.session! }, this.audience());
  }

  /** Also those who seem offline but are in voice. */
  private audience(): AgentPubKeyB64[] {
    return [...new Set([...this.deps.onlinePeers(), ...this.heard.keys()])].filter(
      (peer) => peer !== this.deps.me,
    );
  }

  private heardFrom(peer: AgentPubKeyB64, session: string): void {
    const known = this.heard.get(peer);
    this.heard.set(peer, { session, lastHeard: this.deps.now() });
    if (known?.session === session) return;
    this.hangUp(peer);
    this.deps.onChange();
  }

  /** Ends the call with a member and drops them until they are heard from again. */
  remove(peer: AgentPubKeyB64): void {
    this.hangUp(peer);
    if (this.heard.delete(peer)) this.deps.onChange();
  }

  /** Of two members only one places the call, so that offers never cross. */
  private iCall(peer: AgentPubKeyB64): boolean {
    return this.deps.me < peer;
  }

  private callMissing(): void {
    for (const [peer, { session }] of this.heard) {
      if (this.iCall(peer) && !this.calls.has(peer)) void this.placeCall(peer, session);
    }
  }

  private open(peer: AgentPubKeyB64, id: string, session: string): ActiveCall {
    const active = { id, session, downSince: this.deps.now(), call: this.deps.createCall(peer) };
    this.calls.set(peer, active);
    return active;
  }

  private async placeCall(peer: AgentPubKeyB64, session: string): Promise<void> {
    const active = this.open(peer, this.deps.newId(), session);
    try {
      const sdp = await active.call.offer();
      this.sendCallSignal('offer', peer, active, sdp);
    } catch (e) {
      // The call stays in place, so that `tick` places it again after a while.
      console.warn('[voice] Placing a call failed', e);
    }
  }

  private async takeOffer(
    from: AgentPubKeyB64,
    { call: id, session, sdp }: Extract<VoiceSignal, { type: 'offer' | 'answer' }>,
  ): Promise<void> {
    if (this.iCall(from) || this.calls.get(from)?.id === id) return;
    this.hangUp(from);
    const active = this.open(from, id, session);
    try {
      this.sendCallSignal('answer', from, active, await active.call.answer(sdp));
    } catch (e) {
      console.warn('[voice] Answering a call failed', e);
    }
  }

  private async takeAnswer(
    from: AgentPubKeyB64,
    { call: id, sdp }: Extract<VoiceSignal, { type: 'offer' | 'answer' }>,
  ): Promise<void> {
    const active = this.calls.get(from);
    if (!this.iCall(from) || active?.id !== id) return;
    try {
      await active.call.accept(sdp);
    } catch (e) {
      console.warn('[voice] Taking an answer failed', e);
    }
  }

  private sendCallSignal(
    type: 'offer' | 'answer',
    peer: AgentPubKeyB64,
    active: ActiveCall,
    sdp: string,
  ): void {
    // Preparing the call takes a moment, in which it can have ended.
    if (!this.session || this.calls.get(peer) !== active) return;
    this.deps.send({ type, session: this.session, to: active.session, call: active.id, sdp }, [
      peer,
    ]);
  }

  private hangUp(peer: AgentPubKeyB64): void {
    const active = this.calls.get(peer);
    if (!active) return;
    this.calls.delete(peer);
    active.call.close();
  }
}
