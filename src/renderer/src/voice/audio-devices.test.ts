import { describe, expect, it } from 'vitest';
import { audioDevices, isPluggedIn } from './audio-devices.js';

const device = (kind: MediaDeviceKind, deviceId: string, label = deviceId) =>
  ({ kind, deviceId, label }) as MediaDeviceInfo;

describe('audioDevices', () => {
  it('lists each microphone and speaker once, without the system aliases', () => {
    const devices = audioDevices([
      device('audioinput', 'default', 'Default - Headset'),
      device('audioinput', 'communications', 'Communications - Headset'),
      device('audioinput', 'a', 'Headset'),
      device('videoinput', 'c', 'Camera'),
      device('audiooutput', 'default', 'Default - Speakers'),
      device('audiooutput', 'b', 'Speakers'),
    ]);
    expect(devices).toEqual({
      microphones: [{ id: 'a', label: 'Headset' }],
      speakers: [{ id: 'b', label: 'Speakers' }],
    });
  });

  it('knows whether a chosen device is plugged in', () => {
    const { speakers } = audioDevices([device('audiooutput', 'b')]);
    expect(isPluggedIn({ id: 'b', label: 'Speakers' }, speakers)).toBe(true);
    expect(isPluggedIn({ id: 'x', label: 'Gone' }, speakers)).toBe(false);
  });
});
