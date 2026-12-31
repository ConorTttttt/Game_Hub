import { RealtimeChannel } from '@theweave/api/dist/realtime-channel.js';

import { playMatch } from './match';

onmessage = async (e: MessageEvent<{ port: MessagePort; seconds: number }>) => {
  const channel = new RealtimeChannel(e.data.port);
  if (channel.state !== 'connected') {
    await new Promise<void>((resolve) => {
      channel.on('state', (state) => state === 'connected' && resolve());
    });
  }
  postMessage(await playMatch(channel, e.data.seconds));
};
