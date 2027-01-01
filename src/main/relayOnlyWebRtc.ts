/**
 * Limits WebRTC in a game's page to TURN relays, because players learn each
 * other's IP address from any other WebRTC connection. A game that got its
 * servers from `client.relay` works as before, and one without a relay finds
 * no route.
 *
 * It keeps a game from showing the address by mistake. It is no wall against a
 * hostile game, which could get an untouched RTCPeerConnection from a frame of
 * its own. Games come from the store, where they are checked.
 */
export const RELAY_ONLY_WEBRTC_SCRIPT = `(() => {
  const Native = window.RTCPeerConnection;
  if (!Native) return;
  const relayed = (config) => ({ ...config, iceTransportPolicy: 'relay' });
  class RelayOnlyPeerConnection extends Native {
    constructor(config) {
      super(relayed(config));
    }
    setConfiguration(config) {
      super.setConfiguration(relayed(config));
    }
  }
  for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection']) {
    Object.defineProperty(window, name, { value: RelayOnlyPeerConnection });
  }
})();`;
