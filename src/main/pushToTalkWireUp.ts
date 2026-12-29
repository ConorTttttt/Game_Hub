import { app, ipcMain } from 'electron';
import { parseKeyCode, PushToTalk } from './pushToTalk';

/** Must run before the first window opens, because it follows every new window. */
export function wireUpPushToTalk(onHeld: (held: boolean) => void): void {
  const pushToTalk = new PushToTalk(onHeld);
  app.on('browser-window-created', (_e, window) => pushToTalk.follow(window));
  ipcMain.handle('push-to-talk-watch', (_e, code: unknown) => pushToTalk.watch(parseKeyCode(code)));
}
