import type { BrowserWindow, Input } from 'electron';

/** The part of Electron's `Input` that push-to-talk looks at. */
export type KeyInput = Pick<Input, 'type' | 'code'>;

/**
 * Follows the push-to-talk key in all windows. This happens in the main
 * process because a game runs in an iframe of its own origin, and the keys
 * pressed there never reach the renderer. Only the chosen key is looked at,
 * and only while voice asks for it.
 */
export class PushToTalk {
  private code: string | null = null;
  private held = false;

  constructor(private readonly onHeld: (held: boolean) => void) {}

  watch(code: string | null): void {
    if (code === this.code) return;
    this.release();
    this.code = code;
  }

  keyInput({ type, code }: KeyInput): void {
    if (this.code === null || code !== this.code) return;
    if (type === 'keyDown' && !this.held) {
      this.held = true;
      this.onHeld(true);
    } else if (type === 'keyUp') {
      this.release();
    }
  }

  /** A window that loses the focus does not see the key go up. */
  release(): void {
    if (!this.held) return;
    this.held = false;
    this.onHeld(false);
  }

  follow(window: BrowserWindow): void {
    window.webContents.on('before-input-event', (_e, input) => this.keyInput(input));
    window.on('blur', () => this.release());
  }
}

/** Checks the key code that the renderer sent. */
export function parseKeyCode(value: unknown): string | null {
  if (value === null) return null;
  if (typeof value !== 'string' || !/^[A-Za-z0-9]{1,32}$/.test(value)) {
    throw new Error('Not a key code');
  }
  return value;
}
