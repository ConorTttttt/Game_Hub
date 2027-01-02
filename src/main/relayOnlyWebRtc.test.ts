import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { RELAY_ONLY_WEBRTC_SCRIPT } from './relayOnlyWebRtc';

class NativeConnection {
  constructor(public config?: Record<string, unknown>) {}
  setConfiguration(config?: Record<string, unknown>) {
    this.config = config;
  }
}

describe('WebRTC in the page of a game', () => {
  const page = { RTCPeerConnection: NativeConnection, webkitRTCPeerConnection: NativeConnection };
  vm.runInNewContext(RELAY_ONLY_WEBRTC_SCRIPT, { window: page });

  it('connects through relays only, whatever the game asks for', () => {
    const iceServers = [{ urls: 'turn:t.example.org' }];
    for (const Connection of [page.RTCPeerConnection, page.webkitRTCPeerConnection]) {
      const pc = new Connection({ iceServers, iceTransportPolicy: 'all' });
      expect(pc.config).toEqual({ iceServers, iceTransportPolicy: 'relay' });
      pc.setConfiguration({ iceTransportPolicy: 'all' });
      expect(pc.config).toEqual({ iceTransportPolicy: 'relay' });
      expect(new Connection().config).toEqual({ iceTransportPolicy: 'relay' });
      expect(pc).toBeInstanceOf(NativeConnection);
    }
  });

  it('leaves a page without WebRTC alone', () => {
    expect(() => vm.runInNewContext(RELAY_ONLY_WEBRTC_SCRIPT, { window: {} })).not.toThrow();
  });
});
