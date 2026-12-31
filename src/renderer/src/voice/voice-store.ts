import {
  decodeHashFromBase64,
  encodeHashToBase64,
  type AgentPubKey,
  type AgentPubKeyB64,
  type DnaHash,
  type DnaHashB64,
} from '@holochain/client';
import { writable, type Readable } from '@holochain-open-dev/stores';
import type { AudioDevice } from './audio-devices.js';
import {
  isMyConnection,
  MEASURE_INTERVAL_MS,
  type ConnectionProblem,
} from './connection-quality.js';
import { voiceIceServers } from './ice-servers.js';
import { captureMicrophone, Microphone } from './microphone.js';
import { VoiceMixer, type MixerChannel } from './voice-mixer.js';
import { VoiceRoom } from './voice-room.js';
import { parseVoiceSignal } from './voice-signal.js';
import { withVolume, type VoiceSettings } from './voice-settings.js';
import { WebRtcCall } from './webrtc-call.js';

const TICK_MS = 1000;
const TALKING_POLL_MS = 100;

export interface VoiceMember {
  agent: AgentPubKeyB64;
  connected: boolean;
  talking: boolean;
  /** What is wrong with the connection between us, if anything. */
  problem: ConnectionProblem | undefined;
}

export interface VoiceState {
  /** The group that I am in voice with. */
  joinedGroup: DnaHashB64 | undefined;
  /** The other members in voice, for each group. */
  members: Record<DnaHashB64, VoiceMember[]>;
  full: Record<DnaHashB64, boolean>;
  micOn: boolean;
  /** Whether the others can hear me now. */
  micLive: boolean;
  micError: string | undefined;
  talking: boolean;
  /** Whether the connections are bad because of my side. */
  myConnectionIsWeak: boolean;
  deafened: boolean;
  settings: VoiceSettings;
}

export interface VoiceStoreDeps {
  myPubKey(group: DnaHash): Promise<AgentPubKeyB64>;
  send(group: DnaHash, content: string, to: AgentPubKey[]): Promise<void>;
  onlinePeers(group: DnaHashB64): AgentPubKeyB64[];
  callService(service: string, op: string, args?: unknown): Promise<unknown>;
  /** Watches a key in every window, or none. */
  watchPushToTalkKey(code: string | null): void;
  loadSettings(): VoiceSettings;
  saveSettings(settings: VoiceSettings): void;
}

/**
 * Voice in all groups. I can be in voice with one group at a time. This
 * outlives the group stores, which are replaced when groups or Tools change,
 * so that a call continues while games are added, opened and closed.
 */
export class VoiceStore {
  private readonly rooms = new Map<DnaHashB64, VoiceRoom>();
  private readonly calls = new Map<AgentPubKeyB64, WebRtcCall>();
  private readonly mic: Microphone;
  private readonly _state = writable<VoiceState>(undefined as unknown as VoiceState);
  readonly state: Readable<VoiceState> = this._state;
  private mixer: VoiceMixer | undefined;
  private myLevel: MixerChannel | undefined;
  private joined: DnaHashB64 | undefined;
  private deafened = false;
  private settings: VoiceSettings;
  private talkingTimer: ReturnType<typeof setInterval> | undefined;
  private measureTimer: ReturnType<typeof setInterval> | undefined;
  private lastState = '';

  constructor(private readonly deps: VoiceStoreDeps) {
    this.settings = deps.loadSettings();
    this.mic = new Microphone(
      () => captureMicrophone(this.settings),
      () => this.publish(),
    );
    this.mic.setMode(this.settings.micMode);
    this.mic.onTrack((track) => {
      this.myLevel?.close();
      this.myLevel = track ? this.mixer?.measure(new MediaStream([track])) : undefined;
      this.watchKey();
    });
    // A chosen speaker can be unplugged and come back during a call.
    navigator.mediaDevices.addEventListener('devicechange', () => this.useSpeaker());
    this.publish();
    setInterval(() => {
      for (const room of this.rooms.values()) room.tick();
      this.publish();
    }, TICK_MS);
  }

  /** A signal on the voice stream of a group. Holochain vouches for who sent it. */
  async receive(group: DnaHash, from: AgentPubKey, content: string): Promise<void> {
    const signal = parseVoiceSignal(content);
    if (!signal) return;
    const room = await this.room(group);
    await room.receive(encodeHashToBase64(from), signal);
    this.publish();
  }

  async join(group: DnaHash): Promise<void> {
    const id = encodeHashToBase64(group);
    if (this.joined === id) return;
    const room = await this.room(group);
    if (room.isFull()) throw new Error('This voice party is full');
    this.leave();
    this.mixer = new VoiceMixer();
    this.mixer.setDeafened(this.deafened);
    this.useSpeaker();
    this.joined = id;
    room.join();
    this.talkingTimer = setInterval(() => this.publish(), TALKING_POLL_MS);
    this.measureTimer = setInterval(() => this.measure(), MEASURE_INTERVAL_MS);
    this.publish();
  }

  leave(): void {
    if (!this.joined) return;
    const room = this.rooms.get(this.joined);
    this.joined = undefined;
    clearInterval(this.talkingTimer);
    clearInterval(this.measureTimer);
    this.mic.turnOff();
    room?.leave();
    this.calls.clear();
    void this.mixer?.close();
    this.mixer = undefined;
    this.publish();
  }

  /** I left the group itself, or it is gone. */
  forgetGroup(group: DnaHash): void {
    const id = encodeHashToBase64(group);
    if (this.joined === id) this.leave();
    this.rooms.delete(id);
    this.publish();
  }

  /** Hangs up on a member whom I blocked, in every group. */
  forgetMember(agent: AgentPubKeyB64): void {
    for (const room of this.rooms.values()) room.remove(agent);
    this.publish();
  }

  async toggleMic(): Promise<void> {
    if (!this.joined) return;
    if (this.mic.isOn) this.mic.turnOff();
    else await this.mic.turnOn();
  }

  toggleDeafened(): void {
    this.deafened = !this.deafened;
    this.mixer?.setDeafened(this.deafened);
    this.publish();
  }

  pushToTalk(held: boolean): void {
    this.mic.setHeld(held);
  }

  changeSettings(change: Partial<VoiceSettings>): void {
    this.settings = { ...this.settings, ...change };
    this.deps.saveSettings(this.settings);
    this.mic.setMode(this.settings.micMode);
    this.watchKey();
    this.publish();
  }

  /** A device that is chosen during a call is used at once. */
  chooseMicrophone(microphone: AudioDevice | undefined): void {
    this.changeSettings({ microphone });
    void this.mic.reopen();
  }

  setNoiseRemoval(noiseRemoval: boolean): void {
    this.changeSettings({ noiseRemoval });
    void this.mic.reopen();
  }

  chooseSpeaker(speaker: AudioDevice | undefined): void {
    this.changeSettings({ speaker });
    this.useSpeaker();
  }

  /** How loud I hear a member, from 0 to `MAX_VOLUME`. Nobody else notices. */
  setVolume(agent: AgentPubKeyB64, volume: number): void {
    this.changeSettings({ volumes: withVolume(this.settings.volumes, agent, volume) });
    this.calls.get(agent)?.setVolume(this.volumeOf(agent));
  }

  private volumeOf(agent: AgentPubKeyB64): number {
    return this.settings.volumes[agent] ?? 1;
  }

  private measure(): void {
    for (const call of this.calls.values()) {
      call.measure().catch((e) => console.warn('[voice] Measuring a call failed', e));
    }
  }

  private useSpeaker(): void {
    this.mixer
      ?.setSpeaker(this.settings.speaker)
      .catch((e) => console.warn('[voice] Switching the speaker failed', e));
  }

  /** The key is watched only while it can do something. */
  private watchKey(): void {
    const { micMode, pushToTalkKey } = this.settings;
    this.deps.watchPushToTalkKey(
      this.mic.isOn && micMode === 'push-to-talk' ? pushToTalkKey : null,
    );
  }

  private async room(group: DnaHash): Promise<VoiceRoom> {
    const id = encodeHashToBase64(group);
    const me = this.rooms.has(id) ? undefined : await this.deps.myPubKey(group);
    let room = this.rooms.get(id);
    if (!room) {
      room = new VoiceRoom({
        me: me!,
        send: (signal, to) => {
          if (to.length === 0) return;
          this.deps
            .send(group, JSON.stringify(signal), to.map(decodeHashFromBase64))
            .catch((e) => console.warn('[voice] Sending a signal failed', e));
        },
        onlinePeers: () => this.deps.onlinePeers(id),
        createCall: (peer) => this.createCall(id, peer),
        onChange: () => this.publish(),
        now: () => Date.now(),
        newId: () => crypto.randomUUID(),
      });
      this.rooms.set(id, room);
    }
    return room;
  }

  private createCall(group: DnaHashB64, peer: AgentPubKeyB64): WebRtcCall {
    const call = new WebRtcCall(
      () => voiceIceServers(this.deps.callService, group),
      this.mic,
      this.mixer!,
      this.volumeOf(peer),
    );
    this.calls.set(peer, call);
    return call;
  }

  private publish(): void {
    const members: VoiceState['members'] = {};
    const full: VoiceState['full'] = {};
    for (const [id, room] of this.rooms) {
      members[id] = room.members().map((agent) => {
        const connected = room.isConnected(agent);
        return {
          agent,
          connected,
          talking: connected && (this.calls.get(agent)?.isTalking() ?? false),
          problem: connected ? this.calls.get(agent)?.problem() : undefined,
        };
      });
      full[id] = room.isFull();
    }
    const state: VoiceState = {
      joinedGroup: this.joined,
      members,
      full,
      micOn: this.mic.isOn,
      micLive: this.mic.isLive,
      micError: this.mic.error,
      talking: this.mic.isLive && (this.myLevel?.isTalking() ?? false),
      myConnectionIsWeak: isMyConnection(
        (members[this.joined ?? ''] ?? []).filter((m) => m.connected).map((m) => m.problem),
      ),
      deafened: this.deafened,
      settings: this.settings,
    };
    // Levels are polled often; the views render again only when something changed.
    const serialized = JSON.stringify(state);
    if (serialized === this.lastState) return;
    this.lastState = serialized;
    this._state.set(state);
  }
}
