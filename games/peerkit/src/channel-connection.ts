import { AbstractMultiaddrConnection, type SendResult } from '@libp2p/utils';
import type { Logger, MessageStreamDirection } from '@libp2p/interface';
import type { Multiaddr } from '@multiformats/multiaddr';
import type { Uint8ArrayList } from 'uint8arraylist';

/** Chromium refuses data channel messages above 256 KiB; other stacks stop sooner. */
const MAX_MESSAGE_BYTES = 64 * 1024;
const PAUSE_ABOVE_BYTES = 1024 * 1024;
const RESUME_BELOW_BYTES = 256 * 1024;

/** A libp2p connection over one ordered, reliable WebRTC data channel. */
export class ChannelConnection extends AbstractMultiaddrConnection {
  constructor(
    private readonly pc: RTCPeerConnection,
    private readonly channel: RTCDataChannel,
    init: { remoteAddr: Multiaddr; direction: MessageStreamDirection; log: Logger },
  ) {
    super({ ...init, maxMessageSize: MAX_MESSAGE_BYTES });
    channel.bufferedAmountLowThreshold = RESUME_BELOW_BYTES;
    channel.onbufferedamountlow = () => {
      if (this.writableNeedsDrain) this.safeDispatchEvent('drain');
    };
    channel.onmessage = ({ data }: MessageEvent<ArrayBuffer>) => this.onData(new Uint8Array(data));
    channel.onclose = () => this.lost();
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') this.lost();
    };
  }

  sendData(data: Uint8ArrayList): SendResult {
    // A copy of its own: the channel takes no view of a shared buffer.
    this.channel.send(new Uint8Array(data.subarray()));
    return {
      sentBytes: data.byteLength,
      canSendMore: this.channel.bufferedAmount < PAUSE_ABOVE_BYTES,
    };
  }

  async sendClose(): Promise<void> {
    this.channel.close();
    this.pc.close();
  }

  sendReset(): void {
    this.channel.close();
    this.pc.close();
  }

  // The channel cannot hold incoming data back; libp2p buffers it meanwhile.
  sendPause(): void {}
  sendResume(): void {}

  private lost(): void {
    this.onTransportClosed();
    this.pc.close();
  }
}
