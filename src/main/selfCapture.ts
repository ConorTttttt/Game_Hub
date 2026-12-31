import { session, type BrowserWindow } from 'electron';

/**
 * Lets the hub's main window capture its own picture, for a livestream of a
 * game. The window then narrows the capture to the game's frame. A game that
 * asks for itself gets nothing.
 */
export function allowSelfCapture(mainWindow: () => BrowserWindow | null | undefined): void {
  session.defaultSession.setDisplayMediaRequestHandler((request, callback) => {
    const main = mainWindow();
    const own = main && !main.isDestroyed() ? main.webContents.mainFrame : undefined;
    const isOwn =
      !!own &&
      !!request.frame &&
      request.frame.processId === own.processId &&
      request.frame.routingId === own.routingId;
    callback(isOwn ? { video: own } : {});
  });
}
