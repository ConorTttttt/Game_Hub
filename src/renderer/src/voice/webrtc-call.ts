import { ConnectionQuality, readCounters, type ConnectionProblem } from './connection-quality.js';
import type { Microphone } from './microphone.js';
import type { VoiceChannel, VoiceMixer } from './voice-mixer.js';
import type { VoiceCall } from './voice-room.js';

/** An unreachable STUN or TURN server must not hold up a call. */
const GATHER_TIMEOUT_MS = 2500;
/**
 * Fuller than the 32 kbit/s that Chromium picks for speech. Each member of a
 * full party uploads this seven times, and twice over because of the
 * redundancy, so it should not go much higher.
 */
export const VOICE_BITRATE = 48_000;

export class WebRtcCall implements VoiceCall {
  private pc: RTCPeerConnection | undefined;
  private channel: VoiceChannel | undefined;
  private closed = false;
  private readonly quality = new ConnectionQuality();
  private readonly stopFollowingMic: () => void;

  constructor(
    private readonly iceServers: () => Promise<RTCIceServer[]>,
    private readonly mic: Microphone,
    private readonly mixer: VoiceMixer,
    private volume: number,
  ) {
    this.stopFollowingMic = mic.onTrack((track) => {
      this.sender()
        ?.replaceTrack(track)
        .catch((e) => console.warn('[voice] Switching the microphone failed', e));
    });
  }

  async offer(): Promise<string> {
    const pc = await this.connect();
    preferRedundancy(pc.addTransceiver('audio', { direction: 'sendrecv' }));
    await this.sender()?.replaceTrack(this.mic.currentTrack);
    await pc.setLocalDescription(await pc.createOffer());
    return gathered(pc);
  }

  async answer(offerSdp: string): Promise<string> {
    const pc = await this.connect();
    await pc.setRemoteDescription({ type: 'offer', sdp: offerSdp });
    const transceiver = pc.getTransceivers()[0];
    if (transceiver) {
      transceiver.direction = 'sendrecv';
      preferRedundancy(transceiver);
    }
    await this.sender()?.replaceTrack(this.mic.currentTrack);
    await pc.setLocalDescription(await pc.createAnswer());
    await this.raiseBitrate();
    return gathered(pc);
  }

  async accept(answerSdp: string): Promise<void> {
    if (this.pc?.signalingState !== 'have-local-offer') return;
    await this.pc.setRemoteDescription({ type: 'answer', sdp: answerSdp });
    await this.raiseBitrate();
  }

  isConnected(): boolean {
    return this.pc?.connectionState === 'connected';
  }

  isTalking(): boolean {
    return this.channel?.isTalking() ?? false;
  }

  /** To be called every `MEASURE_INTERVAL_MS`. */
  async measure(): Promise<void> {
    if (!this.pc || !this.isConnected()) return;
    const reports: Array<Record<string, unknown>> = [];
    (await this.pc.getStats()).forEach((report) => reports.push(report));
    this.quality.add(readCounters(reports));
  }

  problem(): ConnectionProblem | undefined {
    return this.isConnected() ? this.quality.problem() : undefined;
  }

  setVolume(volume: number): void {
    this.volume = volume;
    this.channel?.setVolume(volume);
  }

  close(): void {
    this.closed = true;
    this.stopFollowingMic();
    this.channel?.close();
    this.channel = undefined;
    this.pc?.close();
  }

  private async connect(): Promise<RTCPeerConnection> {
    const iceServers = await this.iceServers();
    if (this.closed) throw new Error('The call has ended');
    const pc = new RTCPeerConnection({ iceServers });
    pc.ontrack = ({ track, streams }) => {
      if (track.kind !== 'audio' || this.closed) return;
      this.channel?.close();
      this.channel = this.mixer.play(streams[0] ?? new MediaStream([track]), this.volume);
    };
    this.pc = pc;
    return pc;
  }

  /** Possible only once both sides have agreed on the call. */
  private async raiseBitrate(): Promise<void> {
    const sender = this.sender();
    const parameters = sender?.getParameters();
    if (!sender || !parameters?.encodings[0]) return;
    parameters.encodings[0].maxBitrate = VOICE_BITRATE;
    try {
      await sender.setParameters(parameters);
    } catch (e) {
      // The call works without it, only with a plainer sound.
      console.warn('[voice] Raising the bitrate failed', e);
    }
  }

  private sender(): RTCRtpSender | undefined {
    return this.pc?.getTransceivers()[0]?.sender;
  }
}

/**
 * Sends each piece of audio a second time with the next one, so that a lost
 * packet is not heard. Chromium does this only if RED comes before Opus.
 */
function preferRedundancy(transceiver: RTCRtpTransceiver): void {
  const codecs = RTCRtpReceiver.getCapabilities('audio')?.codecs ?? [];
  const isRed = ({ mimeType }: { mimeType: string }) => mimeType.toLowerCase() === 'audio/red';
  if (!codecs.some(isRed)) return;
  transceiver.setCodecPreferences([
    ...codecs.filter(isRed),
    ...codecs.filter((codec) => !isRed(codec)),
  ]);
}

/** The local description, once the ways to reach me are known or after a short wait. */
async function gathered(pc: RTCPeerConnection): Promise<string> {
  if (pc.iceGatheringState !== 'complete') {
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, GATHER_TIMEOUT_MS);
      pc.addEventListener('icegatheringstatechange', () => {
        if (pc.iceGatheringState !== 'complete') return;
        clearTimeout(timer);
        resolve();
      });
    });
  }
  return pc.localDescription?.sdp ?? '';
}
