import { loadRnnoise, RnnoiseWorkletNode } from '@sapphi-red/web-noise-suppressor';
import rnnoiseWasmUrl from '@sapphi-red/web-noise-suppressor/rnnoise.wasm?url';
import rnnoiseSimdWasmUrl from '@sapphi-red/web-noise-suppressor/rnnoise_simd.wasm?url';
import rnnoiseWorkletUrl from '@sapphi-red/web-noise-suppressor/rnnoiseWorklet.js?url';

export interface FilteredTrack {
  track: MediaStreamTrack;
  close(): void;
}

/**
 * Keeps the voice in a microphone track and removes the rest, such as typing
 * and fans. It runs RNNoise on this computer; no audio is sent anywhere for it.
 */
export async function filterNoise(microphone: MediaStreamTrack): Promise<FilteredTrack> {
  // RNNoise only knows sound at 48 kHz.
  const context = new AudioContext({ sampleRate: 48_000 });
  try {
    const [wasmBinary] = await Promise.all([
      loadRnnoise({ url: rnnoiseWasmUrl, simdUrl: rnnoiseSimdWasmUrl }),
      context.audioWorklet.addModule(rnnoiseWorkletUrl),
      context.resume(),
    ]);
    const filter = new RnnoiseWorkletNode(context, { wasmBinary, maxChannels: 1 });
    // A second channel would come out silent and halve the volume.
    filter.channelCount = 1;
    filter.channelCountMode = 'explicit';
    const output = context.createMediaStreamDestination();
    output.channelCount = 1;
    context
      .createMediaStreamSource(new MediaStream([microphone]))
      .connect(filter)
      .connect(output);
    return {
      track: output.stream.getAudioTracks()[0],
      close: () => {
        filter.destroy();
        void context.close();
      },
    };
  } catch (e) {
    void context.close();
    throw e;
  }
}
