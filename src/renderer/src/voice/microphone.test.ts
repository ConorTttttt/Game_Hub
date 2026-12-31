import { describe, expect, it, vi } from 'vitest';
import { Microphone } from './microphone.js';

function fakeTrack() {
  return { enabled: true, onended: null, stop: vi.fn() } as unknown as MediaStreamTrack;
}

describe('Microphone', () => {
  it('is off at first, and releases the device when turned off', async () => {
    const track = fakeTrack();
    const mic = new Microphone(
      async () => track,
      () => {},
    );
    const tracks: Array<MediaStreamTrack | null> = [];
    mic.onTrack((t) => tracks.push(t));
    expect(mic.isOn).toBe(false);
    await mic.turnOn();
    expect(mic.isLive).toBe(true);
    mic.turnOff();
    expect(track.stop).toHaveBeenCalled();
    expect(mic.isLive).toBe(false);
    expect(tracks).toEqual([track, null]);
  });

  it('releases the device when turned off while it opens', async () => {
    const track = fakeTrack();
    let open!: (t: MediaStreamTrack) => void;
    const mic = new Microphone(
      () => new Promise((r) => (open = r)),
      () => {},
    );
    const turningOn = mic.turnOn();
    mic.turnOff();
    open(track);
    await turningOn;
    expect(track.stop).toHaveBeenCalled();
    expect(mic.isOn).toBe(false);
  });

  it('keeps one device when turned off and on again while it opens', async () => {
    const opens: Array<(t: MediaStreamTrack) => void> = [];
    const mic = new Microphone(
      () => new Promise((r) => opens.push(r)),
      () => {},
    );
    const first = mic.turnOn();
    mic.turnOff();
    const second = mic.turnOn();
    const [a, b] = [fakeTrack(), fakeTrack()];
    opens[0](a);
    opens[1](b);
    await Promise.all([first, second]);
    expect(mic.currentTrack).toBe(b);
    expect(a.stop).toHaveBeenCalled();
  });

  it('sends only while the key is held in push-to-talk', async () => {
    const mic = new Microphone(
      async () => fakeTrack(),
      () => {},
    );
    mic.setMode('push-to-talk');
    await mic.turnOn();
    expect(mic.isOn).toBe(true);
    expect(mic.isLive).toBe(false);
    mic.setHeld(true);
    expect(mic.isLive).toBe(true);
    mic.setHeld(false);
    expect(mic.isLive).toBe(false);
    mic.setMode('open');
    expect(mic.isLive).toBe(true);
  });

  it('reports why it could not turn on, and can be tried again', async () => {
    let fail = true;
    const mic = new Microphone(
      async () => {
        if (fail) throw new Error('denied');
        return fakeTrack();
      },
      () => {},
    );
    await mic.turnOn();
    expect(mic.error).toBe('denied');
    fail = false;
    await mic.turnOn();
    expect(mic.error).toBeUndefined();
    expect(mic.isOn).toBe(true);
  });

  it('turns off when the device goes away', async () => {
    const track = fakeTrack();
    const mic = new Microphone(
      async () => track,
      () => {},
    );
    await mic.turnOn();
    track.onended?.(new Event('ended'));
    expect(mic.isOn).toBe(false);
  });

  it('moves to another device without a gap', async () => {
    const [a, b] = [fakeTrack(), fakeTrack()];
    const opened = [a, b];
    const mic = new Microphone(
      async () => opened.shift()!,
      () => {},
    );
    await mic.reopen();
    expect(mic.isOn).toBe(false);
    await mic.turnOn();
    const tracks: Array<MediaStreamTrack | null> = [];
    mic.onTrack((t) => tracks.push(t));
    await mic.reopen();
    expect(tracks).toEqual([b]);
    expect(a.stop).toHaveBeenCalled();
    a.onended?.(new Event('ended'));
    expect(mic.currentTrack).toBe(b);
  });

  it('keeps the device it has when another one does not open', async () => {
    const track = fakeTrack();
    let fail = false;
    const mic = new Microphone(
      async () => {
        if (fail) throw new Error('busy');
        return track;
      },
      () => {},
    );
    await mic.turnOn();
    fail = true;
    await mic.reopen();
    expect(mic.error).toBe('busy');
    expect(mic.currentTrack).toBe(track);
    mic.turnOff();
    expect(mic.isOn).toBe(false);
  });
});
