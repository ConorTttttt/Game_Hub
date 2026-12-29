import type { Microphone } from './microphone.js';
import type { MixerChannel, VoiceMixer } from './voice-mixer.js';
import type { VoiceCall } from './voice-room.js';

/** An unreachable STUN or TURN server must not hold up a call. */
const GATHER_TIMEOUT_MS = 2500;

export class WebRtcCall implements VoiceCall {
  private pc: RTCPeerConnection | undefined;
  private channel: MixerChannel | undefined;
  private closed = false;
  private readonly stopFollowingMic: () => void;

  constructor(
    private readonly iceServers: () => Promise<RTCIceServer[]>,
    private readonly mic: Microphone,
    private readonly mixer: VoiceMixer,
  ) {
    this.stopFollowingMic = mic.onTrack((track) => {
      this.sender()
        ?.replaceTrack(track)
        .catch((e) => console.warn('[voice] Switching the microphone failed', e));
    });
  }

  async offer(): Promise<string> {
    const pc = await this.connect();
    pc.addTransceiver('audio', { direction: 'sendrecv' });
    await this.sender()?.replaceTrack(this.mic.currentTrack);
    await pc.setLocalDescription(await pc.createOffer());
    return gathered(pc);
  }

  async answer(offerSdp: string): Promise<string> {
    const pc = await this.connect();
    await pc.setRemoteDescription({ type: 'offer', sdp: offerSdp });
    const transceiver = pc.getTransceivers()[0];
    if (transceiver) transceiver.direction = 'sendrecv';
    await this.sender()?.replaceTrack(this.mic.currentTrack);
    await pc.setLocalDescription(await pc.createAnswer());
    return gathered(pc);
  }

  async accept(answerSdp: string): Promise<void> {
    if (this.pc?.signalingState !== 'have-local-offer') return;
    await this.pc.setRemoteDescription({ type: 'answer', sdp: answerSdp });
  }

  isConnected(): boolean {
    return this.pc?.connectionState === 'connected';
  }

  isTalking(): boolean {
    return this.channel?.isTalking() ?? false;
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
      this.channel = this.mixer.play(streams[0] ?? new MediaStream([track]));
    };
    this.pc = pc;
    return pc;
  }

  private sender(): RTCRtpSender | undefined {
    return this.pc?.getTransceivers()[0]?.sender;
  }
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
